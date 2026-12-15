import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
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

test("invalid SQLite identities never alias and long session IDs remain readable", (t) => {
  const { journal } = setup(t);
  const long = "x".repeat(512);
  journal.commitSource(long, source, () => [start, say]);
  assert.equal(journal.snapshot(long).cursor, "2");
  assert.match(journal.readPage(long).events[0].id, /^sha256:/);
  for (const invalid of [
    "\ud800",
    "\ud801",
    "x\0y",
    " ".repeat(5),
    "x".repeat(513),
  ]) {
    for (const use of [
      () => journal.readPage(invalid),
      () => journal.snapshot(invalid),
      () => journal.commitSource(invalid, source, () => [start]),
      () =>
        journal.commitSource("s", { ...source, streamId: invalid }, () => [
          start,
        ]),
      () => journal.publish(invalid, start),
      () =>
        journal.applyTool(invalid, { operationId: "a" }, () => assert.fail()),
    ])
      assert.throws(use, /identity/);
  }
});
test("warm sources invalidate on external and local commits, including a failed projection", (t) => {
  const { db, journal } = setup(t);
  const another = openJournal(db);
  let seq = 0;
  const next = () => ({ ...source, sequence: String(++seq) });
  journal.commitSource("s", next(), () => [start]);
  another.publish("s", say);
  const same = next();
  assert.throws(
    () =>
      journal.commitSource("s", same, (_, state) => {
        assert.equal(state.sequence, 2);
        throw Error("retry");
      }),
    /retry/,
  );
  journal.commitSource("s", same, (_, state) => {
    assert.equal(state.sequence, 2);
    return Array(127).fill(say);
  });
  assert.equal(
    db.prepare("select seq from session_checkpoints where session='s'").get()
      .seq,
    129,
  );
  journal.commitSource("s", next(), () => [say]);
  assert.equal(another.snapshot("s").cursor, "130");
});

test("source cache observes a second SQLite connection and reopens after an uncheckpointed tail", (t) => {
  const root = mkdtempSync(join(tmpdir(), "kit-source-"));
  const path = join(root, "events.db");
  const a = new DatabaseSync(path),
    b = new DatabaseSync(path);
  t.after(() => {
    if (a.isOpen) a.close();
    if (b.isOpen) b.close();
    rmSync(root, { force: true, recursive: true });
  });
  const journal = openJournal(a),
    external = openJournal(b);
  journal.commitSource("s", source, () => [start]);
  external.publish("s", say);
  const more = { ...source, sequence: "9007199254740994" };
  journal.commitSource("s", more, (_, state) => {
    assert.equal(state.sequence, 2);
    return [say];
  });
  a.close();
  b.close();
  const fresh = new DatabaseSync(path);
  try {
    const resumed = openJournal(fresh);
    assert.deepEqual(
      resumed.commitSource("s", more, () => assert.fail("duplicate")),
      [],
    );
    assert.equal(resumed.snapshot("s").cursor, "3");
  } finally {
    fresh.close();
  }
});
