import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectArk } from "../examples/ark-events.mjs";
import { openJournal } from "../examples/sqlite-host.mjs";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import {
  applyEvents,
  createConversation,
  createCheckpoint,
  restoreCheckpoint,
  watchConversation,
  ResyncRequired,
} from "../dist/core/index.js";

const sessionId = "group",
  createdAt = "2026-12-01T00:00:00Z";
const seal = (draft, seq) => ({
  ...draft,
  version: 1,
  sessionId,
  sequence: seq,
  id: "e" + seq,
  createdAt,
});
const status = (runId, status) => ({
  runId,
  type: "run.status",
  data: { status },
});

test("interleaved Ark bots close independently and only confirmed outcomes refine an unspecified end", () => {
  let s = createConversation(sessionId);
  const push = (d) => (s = applyEvents(s, [seal(d, s.sequence + 1)]));
  const ark = (type, runId, payload = {}, runOutcome) =>
    projectArk(type, payload, {
      runId,
      runOutcome,
      sourceSequence: s.sequence + 1,
    }).forEach(push);
  for (const bot of ["a", "b"]) ark("run.started", bot, { botId: bot });
  ark("message.committed", "a", {
    message: { id: "reply:u:a", role: "assistant", content: "done" },
  });
  ark("run.ended", "a");
  assert.equal(s.runs.get("a").status, "ended");
  assert.equal(s.runs.get("b").status, "running");
  s = restoreCheckpoint(sessionId, createCheckpoint(s));
  const k = (runId, outcome) =>
    projectKernelEvent({
      eventVersion: 1,
      executionId: "exec-" + runId,
      epoch: "1",
      runtimeSequence: "8",
      scope: "run",
      sessionId,
      runId,
      type: "run.closed",
      data: { outcome, cleanup: "confirmed" },
    }).forEach(push);
  k("a", "failed");
  ark("run.ended", "a");
  ark("run.ended", "b", {}, "succeeded");
  k("b", "succeeded");
  assert.equal(s.runs.get("a").status, "failed");
  assert.equal(s.runs.get("b").status, "succeeded");
  assert.throws(() => push(status("a", "succeeded")), /Closed/);
  assert.throws(() => push(status("b", "running")), /Closed/);
  const repeated = seal(status("a", "ended"), s.sequence + 1);
  const final = applyEvents(s, [repeated]);
  assert.equal(applyEvents(final, [repeated]), final);
  assert.equal(
    restoreCheckpoint(sessionId, createCheckpoint(final)).runs.get("a").status,
    "failed",
  );
});

test("live streams and restored checkpoints enforce the same count and UTF-8 byte window", () => {
  const msg = (seq, text) =>
    seal(
      {
        runId: "a",
        type: "message.delta",
        data: { messageId: "answer", role: "assistant", text },
      },
      seq,
    );
  const rows = Array.from({ length: 10000 }, (_, i) => msg(i + 1, "x"));
  let s = createConversation(sessionId);
  for (let i = 0; i < rows.length; i += 50)
    s = applyEvents(s, rows.slice(i, i + 50));
  assert.equal(s.seen.size, 256);
  assert.equal(s.entries.size, 1);
  const answer = [...s.entries.values()][0];
  assert.equal(answer.text, "x".repeat(rows.length));
  for (let replica of [s, restoreCheckpoint(sessionId, createCheckpoint(s))]) {
    assert.equal(applyEvents(replica, [rows.at(-1)]), replica);
    assert.throws(() => applyEvents(replica, [rows[0]]), ResyncRequired);
    assert.throws(
      () =>
        applyEvents(replica, [
          { ...rows.at(-1), data: { ...rows.at(-1).data, text: "other" } },
        ]),
      /conflict/i,
    );
    const emoji = msg(10001, "🌳".repeat(66000));
    replica = applyEvents(replica, [emoji]);
    assert.equal(replica.seen.size, 0);
    assert.equal(replica.seenBytes, 0);
    assert.equal(
      [...replica.entries.values()][0].text,
      answer.text + emoji.data.text,
    );
    const next = msg(10002, "尾");
    replica = applyEvents(replica, [next]);
    assert.equal(
      replica.seenBytes,
      Buffer.byteLength([...replica.seen.values()][0]),
    );
    assert.deepEqual(
      [...restoreCheckpoint(sessionId, createCheckpoint(replica)).seen],
      [...replica.seen],
    );
  }
});

test("SQLite reopens a stored checkpoint, reads only the tail and repairs a damaged cache", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "kit-stability-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "journal.sqlite");
  let db = new DatabaseSync(path);
  let journal = openJournal(db);
  journal.publish(sessionId, { runId: "a", type: "run.started", data: {} });
  journal.snapshot(sessionId);
  db.close();
  db = new DatabaseSync(path);
  t.after(() => db.close());
  const cursors = [];
  journal = openJournal({
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const stmt = db.prepare(sql);
      return sql.includes("seq>?")
        ? {
            all: (...args) => {
              cursors.push(args[1]);
              return stmt.all(...args);
            },
          }
        : stmt;
    },
  });
  journal.publish(sessionId, status("a", "succeeded"));
  let snap = journal.snapshot(sessionId);
  assert.deepEqual(cursors, [1]);
  assert.equal(snap.cursor, "2");
  assert.equal(
    restoreCheckpoint(sessionId, snap.checkpoint).runs.get("a").status,
    "succeeded",
  );
  cursors.length = 0;
  db.prepare(
    "UPDATE session_checkpoints SET seq=9999,checkpoint='{' WHERE session=?",
  ).run(sessionId);
  snap = journal.snapshot(sessionId);
  assert.deepEqual(cursors, [0]);
  assert.equal(snap.cursor, "2");
  cursors.length = 0;
  journal.snapshot(sessionId);
  assert.deepEqual(cursors, [2]);
  const ahead = { ...snap.checkpoint, through: 9999 };
  db.prepare(
    "UPDATE session_checkpoints SET seq=9999,checkpoint=? WHERE session=?",
  ).run(JSON.stringify(ahead), sessionId);
  cursors.length = 0;
  assert.equal(journal.snapshot(sessionId).cursor, "2");
  assert.deepEqual(cursors, [0]);
  cursors.length = 0;
  journal.snapshot(sessionId);
  assert.deepEqual(cursors, [2]);
});

test(
  "a replay outside the live window reloads a checkpoint and resumes without duplicating text",
  { timeout: 5000 },
  async (t) => {
    const msg = (n, text) =>
      seal(
        {
          runId: "a",
          type: "message.delta",
          data: { messageId: "answer", role: "assistant", text },
        },
        n,
      );
    const rows = Array.from({ length: 300 }, (_, i) => msg(i + 1, "x"));
    const state = applyEvents(createConversation(sessionId), rows);
    const checkpoint = createCheckpoint(state);
    let snapshots = 0,
      closedStreams = 0,
      latest;
    const cursors = [];
    let finish;
    const finished = new Promise((resolve) => {
      finish = resolve;
    });
    const source = {
      readPage: async (after) => ({
        events: after === null ? rows : [],
        nextCursor: "300",
      }),
      readSnapshot: async () => {
        snapshots++;
        return { checkpoint, cursor: "300" };
      },
      subscribe(after, onBatch) {
        cursors.push(after);
        if (cursors.length === 1)
          queueMicrotask(() => onBatch({ events: [rows[0]], nextCursor: "1" }));
        else {
          queueMicrotask(() =>
            onBatch({
              events: [rows.at(-1), msg(301, "尾")],
              nextCursor: "301",
            }),
          );
        }
        return () => closedStreams++;
      },
    };
    const stop = watchConversation(
      sessionId,
      source,
      (value) => {
        latest = value;
        if (value.state.sequence === 301) finish();
      },
      1,
    );
    t.after(stop);
    await finished;
    assert.equal(snapshots, 1);
    assert.deepEqual(cursors, ["300", "300"]);
    assert.equal(closedStreams, 1);
    assert.equal(latest.connection, "connected");
    assert.equal(
      [...latest.state.entries.values()][0].text,
      "x".repeat(300) + "尾",
    );
  },
);
