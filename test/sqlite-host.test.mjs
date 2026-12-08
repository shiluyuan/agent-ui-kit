import assert from "node:assert/strict";
import test from "node:test";
import { restoreCheckpoint } from "../dist/core/index.js";
import { id, fact } from "./support/scenario.mjs";

test("SQLite atomically records per-execution facts, host task cards and idempotent tool receipts", async (t) => {
  let Sql;
  try {
    Sql = (await import("node:sqlite")).DatabaseSync;
  } catch {
    t.skip("Node 24 SQLite host example");
    return;
  }
  const { openJournal } = await import("../examples/sqlite-host.mjs");
  const db = new Sql(":memory:");
  t.after(() => db.close());
  const j = openJournal(db);
  j.commitFact(
    fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Hi",
    }),
  );
  j.commitFact(
    fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Hi",
    }),
  );
  assert.throws(
    () =>
      j.commitFact(
        fact("message.completed", {
          messageId: "m",
          role: "assistant",
          text: "Bye",
        }),
      ),
    /Conflicting/,
  );
  j.commitFact({
    ...fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Other",
    }),
    executionId: "x2",
    sessionId: "other",
  });
  const p = {
    executionId: "x",
    epoch: "1",
    callId: "c",
    tool: "create_job",
    operationId: '["x","1","c"]',
    input: {},
  };
  const effect = (_db, emit) => {
    emit({
      runId: "chat",
      type: "task.linked",
      data: {
        taskId: "j",
        originRunId: "chat",
        originMessageId: "m",
        title: "Job",
        status: "queued",
        revision: 1,
      },
    });
    return { status: "succeeded", output: "j" };
  };
  assert.throws(() =>
    j.applyTool(id, p, (db, emit) => {
      effect(db, emit);
      throw Error("rollback");
    }),
  );
  assert.equal(j.readPage(id).events.length, 1);
  assert.deepEqual(
    j.applyTool(id, p, effect),
    j.applyTool(id, p, () => {
      throw Error("duplicate");
    }),
  );
  assert.throws(
    () => j.applyTool(id, { ...p, input: { other: 1 } }, effect),
    /Conflicting/,
  );
  assert.equal(j.readPage(id).events.length, 2);
  assert.equal(j.readPage("other").events.length, 1);
  const snap = j.snapshot(id);
  assert.equal(restoreCheckpoint(id, snap.checkpoint).entries.size, 2);
});
