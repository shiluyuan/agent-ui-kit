// A Node 24 host example. The caller supplies an authenticated session and publishes after commit.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  applyEvents,
  canonical,
  createCheckpoint,
  createConversation,
  parseAgentEvent,
  restoreCheckpoint,
  ResyncRequired,
} from "@shiluyuan/agent-ui-kit/core";
import {
  projectKernelEvent,
  recoverLegacyAcpCheckpoint,
} from "@shiluyuan/agent-ui-kit/adapters/kernel";

// Reject malformed UTF-16 before SQLite encodes distinct identifiers as U+FFFD.
function keyText(value, max = Infinity) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    !value.isWellFormed() ||
    value.includes("\0") ||
    (value.length > max && [...value].length > max)
  )
    throw Error("Invalid journal identity");
  return value;
}

export function openJournal(db) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS session_checkpoints(session TEXT PRIMARY KEY, seq INTEGER NOT NULL, checkpoint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_facts(execution TEXT, epoch TEXT, seq TEXT, frame TEXT NOT NULL, PRIMARY KEY(execution,epoch,seq));
    CREATE TABLE IF NOT EXISTS public_events(session TEXT, seq INTEGER, frame TEXT NOT NULL, PRIMARY KEY(session,seq));
    CREATE TABLE IF NOT EXISTS source_receipts(session TEXT, stream TEXT, run TEXT, seq TEXT, digest TEXT NOT NULL,
      PRIMARY KEY(session,stream,run,seq));
    CREATE INDEX IF NOT EXISTS source_cursor ON source_receipts(session,stream,run,length(seq),seq);
    CREATE TABLE IF NOT EXISTS tool_receipts(operation TEXT PRIMARY KEY, request TEXT NOT NULL, result TEXT NOT NULL);
  `);
  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const append = (sessionId, draft) => {
    keyText(sessionId, 512);
    const { n } = db
      .prepare(
        "SELECT COALESCE(MAX(seq),0)+1 AS n FROM public_events WHERE session=?",
      )
      .get(sessionId);
    const identity = JSON.stringify([sessionId, n]);
    const event = parseAgentEvent({
      ...draft,
      version: 1,
      sessionId,
      sequence: n,
      id:
        identity.length <= 512
          ? identity
          : "sha256:" + createHash("sha256").update(identity).digest("hex"),
      createdAt: new Date().toISOString(),
    });
    db.prepare("INSERT INTO public_events VALUES(?,?,?)").run(
      sessionId,
      n,
      JSON.stringify(event),
    );
    return event;
  };
  function commitFact(fact) {
    return transaction(() => {
      keyText(fact.sessionId, 512);
      const key = [fact.executionId, fact.epoch, fact.runtimeSequence].map(
        (x) => keyText(x),
      );
      const existing = db
        .prepare(
          "SELECT frame FROM runtime_facts WHERE execution=? AND epoch=? AND seq=?",
        )
        .get(...key);
      if (existing) {
        if (!isDeepStrictEqual(JSON.parse(existing.frame), fact))
          throw Error("Conflicting runtime fact");
        return [];
      }
      db.prepare("INSERT INTO runtime_facts VALUES(?,?,?,?)").run(
        ...key,
        JSON.stringify(fact),
      );
      return projectKernelEvent(fact).map((d) => append(fact.sessionId, d));
    });
  }
  // One bounded hot session. Both counters are read under the writer lock:
  // total_changes covers other writers on this handle, data_version other handles.
  let hot;
  const version = () => {
    const { data_version: v } = db.prepare("PRAGMA data_version").get();
    return String(v) + ":" + db.prepare("SELECT total_changes() AS n").get().n;
  };
  /** Authorize the source first. Supply normalized JSON for conflict checks.
   * Project synchronously. Reconstruct in-memory adapters after rollback. */
  function commitSource(
    sessionId,
    { streamId, runId, sequence, frame },
    project,
  ) {
    for (const key of [sessionId, streamId, runId]) keyText(key, 512);
    if (typeof sequence !== "string" || !/^[1-9][0-9]{0,38}$/.test(sequence))
      throw Error("Invalid source identity");
    const encoded = JSON.stringify(frame);
    if (!encoded || !isDeepStrictEqual(JSON.parse(encoded), frame))
      throw Error("Source frame must be JSON");
    const digest = createHash("sha256").update(canonical(frame)).digest("hex");
    let pending;
    const result = transaction(() => {
      const scope = [sessionId, streamId, runId];
      const prior = db
        .prepare(
          `SELECT digest FROM source_receipts
        WHERE session=? AND stream=? AND run=? AND seq=?`,
        )
        .get(...scope, sequence);
      if (prior) {
        if (prior.digest !== digest) throw Error("Conflicting source replay");
        return [];
      }
      const last = db
        .prepare(
          `SELECT seq FROM source_receipts
        WHERE session=? AND stream=? AND run=? ORDER BY length(seq) DESC, seq DESC LIMIT 1`,
        )
        .get(...scope);
      if (last && BigInt(sequence) <= BigInt(last.seq))
        throw Error("Out-of-order source frame");
      const state =
        hot?.state.sessionId === sessionId && hot.version === version()
          ? hot.state
          : loadSnapshot(sessionId, true);
      // The trusted synchronous projector must treat state as read-only.
      hot = undefined;
      const drafts = project(JSON.parse(encoded), state);
      if (!Array.isArray(drafts))
        throw Error("Expected synchronous projection");
      const events = drafts.map((draft) => {
        if (
          draft.runId !== runId ||
          ("sessionId" in draft && draft.sessionId !== sessionId)
        )
          throw Error("Foreign source projection");
        return append(sessionId, draft);
      });
      // Validate the entire transition before publishing any part of a native frame.
      const next = applyEvents(state, events);
      // The public log remains authoritative between checkpoints.
      if (Math.floor(state.sequence / 128) !== Math.floor(next.sequence / 128))
        saveCheckpoint(sessionId, next);
      db.prepare("INSERT INTO source_receipts VALUES(?,?,?,?,?)").run(
        ...scope,
        sequence,
        digest,
      );
      pending = { state: next, version: version() };
      return events;
    });
    if (pending) hot = pending;
    return result;
  }
  function saveCheckpoint(sessionId, state) {
    db.prepare(`INSERT OR REPLACE INTO session_checkpoints VALUES(?,?,?)`).run(
      sessionId,
      state.sequence,
      JSON.stringify(createCheckpoint(state)),
    );
  }
  function applyTool(sessionId, request, mutate) {
    return transaction(() => {
      keyText(sessionId, 512);
      keyText(request.operationId);
      if ("sessionId" in request && request.sessionId !== sessionId)
        throw Error("Foreign tool session");
      const identity = { ...request, sessionId },
        key = request.operationId;
      const found = db
        .prepare("SELECT request,result FROM tool_receipts WHERE operation=?")
        .get(key);
      if (found) {
        if (!isDeepStrictEqual(JSON.parse(found.request), identity))
          throw Error("Conflicting tool operation");
        return JSON.parse(found.result);
      }
      // Only synchronous effects in this database participate in this transaction.
      const result = mutate(db, (draft) => append(sessionId, draft));
      if (
        !result ||
        !["succeeded", "failed", "denied", "unknown"].includes(result.status)
      )
        throw Error("Invalid tool result");
      db.prepare("INSERT INTO tool_receipts VALUES(?,?,?)").run(
        key,
        JSON.stringify(identity),
        JSON.stringify(result),
      );
      return result;
    });
  }
  function readPage(sessionId, after = "0", limit = 100) {
    keyText(sessionId, 512);
    const n = Number(after ?? 0);
    if (
      !Number.isSafeInteger(n) ||
      n < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000
    )
      throw Error("Invalid page");
    const rows = db
      .prepare(
        "SELECT frame FROM public_events WHERE session=? AND seq>? ORDER BY seq LIMIT ?",
      )
      .all(sessionId, n, limit + 1);
    const events = rows.slice(0, limit).map((r) => JSON.parse(r.frame));
    return {
      events,
      nextCursor: String(events.at(-1)?.sequence ?? n),
      hasMore: rows.length > limit,
    };
  }
  function loadSnapshot(sessionId, inTransaction) {
    keyText(sessionId, 512);
    let state = createConversation(sessionId),
      cached,
      invalidRow,
      result;
    if (!inTransaction) db.exec("BEGIN");
    try {
      cached = db
        .prepare(
          "SELECT seq,checkpoint FROM session_checkpoints WHERE session=?",
        )
        .get(sessionId);
      if (cached) {
        try {
          const checkpoint = JSON.parse(cached.checkpoint);
          const { last } = db
            .prepare(
              "SELECT COALESCE(MAX(seq),0) AS last FROM public_events WHERE session=?",
            )
            .get(sessionId);
          if (checkpoint.through !== cached.seq || cached.seq > last)
            throw new ResyncRequired("Stale checkpoint");
          state = restoreCheckpoint(sessionId, checkpoint);
        } catch (error) {
          if (!(
            error instanceof ResyncRequired || error instanceof SyntaxError
          ))
            throw error;
          invalidRow = cached;
          cached = undefined;
        }
      }
      let page;
      do {
        page = readPage(sessionId, String(state.sequence), 1000);
        state = applyEvents(state, page.events);
      } while (page.hasMore);
      if (inTransaction) return state;
      result = {
        checkpoint: createCheckpoint(state),
        cursor: String(state.sequence),
      };
      if (!inTransaction) db.exec("COMMIT");
    } catch (error) {
      if (!inTransaction) db.exec("ROLLBACK");
      throw error;
    }
    // A concurrent reader may already have cached a newer prefix.
    if (state.sequence !== cached?.seq)
      db.prepare(
        `INSERT INTO session_checkpoints VALUES(?,?,?)
        ON CONFLICT(session) DO UPDATE SET seq=excluded.seq,checkpoint=excluded.checkpoint
        WHERE session_checkpoints.seq <= excluded.seq
          OR (session_checkpoints.seq = ? AND session_checkpoints.checkpoint = ?)`,
      ).run(
        sessionId,
        state.sequence,
        JSON.stringify(result.checkpoint),
        invalidRow?.seq ?? null,
        invalidRow?.checkpoint ?? null,
      );
    return result;
  }
  // Explicit read-only repair. Identity comes from a trusted host registry, never the browser.
  // Keep this separate from live snapshot(), the public log and the normal checkpoint cache.
  function readLegacyAcpSnapshot(sessionId, identities) {
    keyText(sessionId, 512);
    for (const s of identities) {
      keyText(s.executionId);
      keyText(s.epoch);
    }
    db.exec("BEGIN");
    try {
      const events = db
        .prepare("SELECT frame FROM public_events WHERE session=? ORDER BY seq")
        .all(sessionId)
        .map((row) => JSON.parse(row.frame));
      const read = db.prepare(
        "SELECT frame FROM runtime_facts WHERE execution=? AND epoch=? ORDER BY length(seq),seq",
      );
      const sources = identities.map(({ executionId, epoch, runId }) => ({
        executionId,
        epoch,
        runId,
        facts: read.all(executionId, epoch).map((row) => JSON.parse(row.frame)),
      }));
      const result = recoverLegacyAcpCheckpoint(sessionId, events, sources);
      db.exec("COMMIT");
      return { ...result, cursor: String(result.checkpoint.through) };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return {
    commitFact,
    readLegacyAcpSnapshot,
    applyTool,
    readPage,
    commitSource,
    snapshot: (id) => loadSnapshot(id, false),
    publish: (sessionId, draft) => transaction(() => append(sessionId, draft)),
  };
}
