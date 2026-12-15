import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openJournal } from "../examples/sqlite-host.mjs";

const frame = { secret: "raw frame", payload: { text: "visible", id: "a" } };
const source = {
  streamId: "stream-1",
  runId: "r",
  sequence: "9007199254740993",
  frame,
};
const start = { runId: "r", type: "run.started", data: {} };
const say = {
  runId: "r",
  type: "message.delta",
  data: { messageId: "m", text: "visible", role: "assistant" },
};
const setup = (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return { journal: openJournal(db), db };
};
test("native receipts survive reopening and never store private frame bodies", (t) => {
  const { journal, db } = setup(t);
  assert.equal(journal.commitSource("s", source, () => [start, say]).length, 2);
  const again = openJournal(db);
  const reordered = {
    payload: { id: "a", text: "visible" },
    secret: "raw frame",
  };
  assert.deepEqual(
    again.commitSource("s", { ...source, frame: reordered }, () =>
      assert.fail(),
    ),
    [],
  );
  assert.throws(
    () =>
      again.commitSource(
        "s",
        { ...source, frame: { ...frame, secret: "other" } },
        () => [],
      ),
    /Conflicting/,
  );
  assert.throws(
    () =>
      again.commitSource(
        "s",
        { ...source, sequence: "9007199254740992" },
        () => [],
      ),
    /Out-of-order/,
  );
  for (const sequence of [1, " 1", "0", "+1", "01", "1e9", "1".repeat(40)])
    assert.throws(
      () => again.commitSource("s", { ...source, sequence }, () => []),
      /identity/,
    );
  assert.equal(again.commitSource("other", source, () => [start]).length, 1);
  assert.equal(
    again.commitSource("s", { ...source, sequence: "9007199254740997" }, () => [
      say,
    ]).length,
    1,
  );
  assert.equal(again.snapshot("s").cursor, "3");
  for (const table of [
    "source_receipts",
    "public_events",
    "session_checkpoints",
  ])
    assert.doesNotMatch(
      JSON.stringify(db.prepare("SELECT * FROM " + table).all()),
      /raw frame/,
    );
});
test("receipt, pages and checkpoint roll back together on scope and protocol errors", (t) => {
  const { journal, db } = setup(t);
  for (const bad of [
    { ...say, runId: "q" },
    { ...say, sessionId: "other" },
    { runId: "r", type: "run.status", data: { status: "typo" } },
  ]) {
    assert.throws(() => journal.commitSource("s", source, () => [start, bad]));
    assert.equal(journal.readPage("s").events.length, 0);
    assert.equal(journal.snapshot("s").cursor, "0");
    assert.equal(
      db.prepare("SELECT count(*) n FROM source_receipts").get().n,
      0,
    );
  }
  assert.equal(journal.commitSource("s", source, () => [start, say]).length, 2);
  const receipt = { operationId: "id", sessionId: "s" };
  journal.applyTool("s", receipt, () => ({ status: "succeeded" }));
  assert.throws(
    () => journal.applyTool("other", receipt, () => assert.fail()),
    /Foreign tool/,
  );
});
