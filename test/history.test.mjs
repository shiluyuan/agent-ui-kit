import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { applyEvents, createCheckpoint, restoreCheckpoint, replayEvents, ResyncRequired, watchConversation } from "../dist/core/index.js";
import { id, seal, comparable } from "./support/scenario.mjs";

for (const name of [
  "background",
  "conversation",
  "optional-families",
  "workspace",
])
  test("checkpoint restores each intermediate state of " + name, () => {
    const rows = readFileSync(
      new URL("../docs/examples/" + name + ".jsonl", import.meta.url),
      "utf8",
    )
      .trim()
      .split("\n")
      .map(JSON.parse);
    for (let n = 1; n <= rows.length; n++) {
      const s = replayEvents(rows[0].sessionId, rows.slice(0, n)),
        replica = restoreCheckpoint(
          s.sessionId,
          JSON.parse(JSON.stringify(createCheckpoint(s))),
        );
      assert.deepEqual(comparable(replica), comparable(s));
      assert.equal(applyEvents(replica, [rows[n - 1]]), replica);
      assert.deepEqual(
        comparable(applyEvents(replica, rows.slice(n))),
        comparable(replayEvents(s.sessionId, rows)),
      );
    }
  });
test("compact history is bounded, validates input and resumes live from its cursor", async () => {
  const rows = seal(
    Array.from({ length: 1500 }, () => [
      "message.delta",
      { role: "assistant", messageId: "one", text: "a" },
    ]),
  );
  const c = createCheckpoint(replayEvents(id, rows));
  assert.equal(c.rows.length, 1);
  assert.ok(c.recent.length <= 256);
  const s = restoreCheckpoint(id, c);
  assert.throws(() => applyEvents(s, [rows[0]]), ResyncRequired);
  assert.equal(applyEvents(s, [rows.at(-1)]), s);
  assert.throws(() => restoreCheckpoint("other", c), ResyncRequired);
  assert.throws(
    () => restoreCheckpoint(id, { ...c, rows: [{}] }),
    ResyncRequired,
  );
  const corrupted = { ...c, recent: [{ ...rows.at(-1), sequence: 9999 }] };
  assert.throws(() => restoreCheckpoint(id, corrupted), ResyncRequired);
  await new Promise((done, reject) => {
    let stop;
    const timer = setTimeout(() => reject(Error("checkpoint timeout")), 2000);
    stop = watchConversation(
      id,
      {
        initialSnapshot: true,
        async readSnapshot() {
          return { checkpoint: c, cursor: "resume" };
        },
        async readPage(cursor) {
          assert.equal(cursor, "resume");
          return { events: [], nextCursor: cursor };
        },
        subscribe(cursor) {
          assert.equal(cursor, "resume");
          return () => {};
        },
      },
      (v) => {
        if (v.connection === "connected") {
          assert.equal(v.state.sequence, 1500);
          clearTimeout(timer);
          queueMicrotask(() => {
            stop();
            done();
          });
        }
      },
    );
  });
});

test("live and restored tool cards preserve omitted inputs, explicit null and resolved arguments", () => {
  const name = "lookup", callId = "shared";
  for (const [prefix, args, expected] of [
    [[], {}, undefined],
    [[], { input: null }, null],
    [[["tool.input.ready", { name, callId, input: { a: 1 } }]], {}, { a: 1 }],
    [[["tool.input.ready", { name, callId, input: { a: 1 } }]], { input: null }, null],
    [[["tool.input.delta", { name, callId, text: '{"a":' }]], { input: { a: 2 } }, { a: 2 }],
  ]) {
    const events = seal([
      ["run.started", {}], ...prefix,
      ["tool.started", { name, callId, ...args }],
      ["tool.completed", { name, callId, status: "succeeded", output: { value: 42 } }],
    ]);
    for (const stream of [events.slice(0, -1), events]) {
      const live = replayEvents(id, stream);
      const restored = restoreCheckpoint(id, JSON.parse(JSON.stringify(createCheckpoint(live))));
      const [tool] = live.entries.values();
      assert.equal(Object.hasOwn(tool, "input"), expected !== undefined);
      assert.deepEqual(tool.input, expected);
      assert.equal(tool.partial, "");
      assert.deepEqual(restored.entries, live.entries);
    }
  }
});
