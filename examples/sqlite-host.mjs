// A Node 24 host example. The caller supplies an authenticated session and publishes after commit.
import { isDeepStrictEqual } from "node:util";
import {
  applyEvents,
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

export function openJournal(db) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS session_checkpoints(session TEXT PRIMARY KEY, seq INTEGER NOT NULL, checkpoint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runtime_facts(execution TEXT, epoch TEXT, seq TEXT, frame TEXT NOT NULL, PRIMARY KEY(execution,epoch,seq));
    CREATE TABLE IF NOT EXISTS public_events(session TEXT, seq INTEGER, frame TEXT NOT NULL, PRIMARY KEY(session,seq));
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
    const { n } = db
      .prepare(
        "SELECT COALESCE(MAX(seq),0)+1 AS n FROM public_events WHERE session=?",
      )
      .get(sessionId);
    const event = parseAgentEvent({
      ...draft,
      version: 1,
      sessionId,
      sequence: n,
      id: JSON.stringify([sessionId, n]),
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
      const key = [fact.executionId, fact.epoch, fact.runtimeSequence];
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
  function applyTool(sessionId, request, mutate) {
    return transaction(() => {
      const identity = { sessionId, ...request },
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
  function snapshot(sessionId) {
    let state = createConversation(sessionId),
      cached,
      invalidRow,
      result;
    db.exec("BEGIN");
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
      result = {
        checkpoint: createCheckpoint(state),
        cursor: String(state.sequence),
      };
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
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
    snapshot,
    publish: (sessionId, draft) => transaction(() => append(sessionId, draft)),
  };
}
