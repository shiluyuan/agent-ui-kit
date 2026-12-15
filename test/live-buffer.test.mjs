import assert from "node:assert/strict";
import test from "node:test";
import { createLiveBuffer } from "../dist/core/index.js";

function harness(options) {
  const batches = [];
  const frames = [];
  const buffer = createLiveBuffer((batch) => batches.push(batch), {
    schedule(flush) {
      const frame = { flush, stops: 0 };
      frames.push(frame);
      return () => frame.stops++;
    },
    ...options,
  });
  return { buffer, batches, frames };
}

test("many cumulative streams share one paint and keep first-seen key order", () => {
  const { buffer, batches, frames } = harness();
  for (let i = 0; i < 10_000; i++)
    buffer.snapshot("bot:" + (i % 32), "progress " + i);
  buffer.snapshot("bot:3", "缩短");
  buffer.snapshot("bot:7", "");
  assert.equal(batches.length, 0);
  assert.equal(frames.length, 1);
  frames[0].flush();
  assert.equal(frames[0].stops, 1);
  assert.equal(batches[0].size, 32);
  assert.deepEqual(
    [...batches[0].keys()],
    Array.from({ length: 32 }, (_, i) => "bot:" + i),
  );
  assert.deepEqual(batches[0].get("bot:3"), {
    type: "snapshot",
    value: "缩短",
  });
  assert.equal(batches[0].get("bot:7").value, "");
  assert.equal(batches[0].get("bot:15").value, "progress 9999");
  buffer.snapshot("bot:3", "next");
  frames[0].flush();
  assert.equal(batches.length, 1);
  buffer.flush();
  buffer.flush();
  assert.equal(batches.length, 2);
  assert.equal(batches[0].get("bot:3").value, "缩短");
  assert.equal(batches[1].get("bot:3").value, "next");
});

test("final before paint publishes one atomic batch and seals only that key", () => {
  const { buffer, batches, frames } = harness({
    merge: (first, last) => ({ ...last, at: first.at }),
  });
  buffer.snapshot("a", { at: 1, text: "A" });
  buffer.snapshot("b", { at: 2, text: "B" });
  buffer.snapshot("a", { at: 3, text: "AB" });
  assert.equal(buffer.complete("a", "final"), true);
  assert.equal(frames[0].stops, 1);
  assert.deepEqual(
    [...batches[0]],
    [
      [
        "a",
        { type: "complete", value: "final", snapshot: { at: 1, text: "AB" } },
      ],
      ["b", { type: "snapshot", value: { at: 2, text: "B" } }],
    ],
  );
  assert.equal(buffer.snapshot("a", { at: 4, text: "late" }), false);
  assert.equal(buffer.complete("a", "duplicate"), false);
  assert.equal(buffer.cancel("a"), false);
  assert.equal(frames.length, 1);
  assert.equal(batches.length, 1);
  assert.equal(buffer.snapshot("b", { at: 5, text: "BC" }), true);
  buffer.flush();
  assert.equal(batches[1].get("b").value.at, 5);
  buffer.complete("b", "");
  assert.deepEqual(batches[2].get("b"), { type: "complete", value: "" });
});

test("cancel drops the unpainted value and prevents resurrection, even before a first draft", () => {
  const { buffer, batches } = harness();
  buffer.snapshot("a", "a");
  buffer.snapshot("b", "b");
  assert.equal(buffer.cancel("a"), true);
  assert.deepEqual(
    [...batches[0]],
    [
      ["a", { type: "cancel" }],
      ["b", { type: "snapshot", value: "b" }],
    ],
  );
  assert.equal(buffer.cancel("a"), false);
  assert.equal(buffer.complete("a", "late"), false);
  assert.equal(buffer.cancel("c"), true);
  assert.equal(buffer.snapshot("c", "late"), false);
  assert.equal(buffer.complete("d", "no draft"), true);
  assert.deepEqual(batches[2].get("d"), {
    type: "complete",
    value: "no draft",
  });
});

test("discard allows a fresh stream, dispose permanently rejects stale writers", () => {
  const { buffer, batches, frames } = harness();
  buffer.cancel("a");
  buffer.snapshot("b", "old");
  buffer.discard();
  assert.equal(frames[0].stops, 1);
  assert.equal(buffer.snapshot("a", "new"), true);
  frames[0].flush();
  assert.equal(batches.length, 1);
  frames[1].flush();
  assert.deepEqual(
    [...batches[1]],
    [["a", { type: "snapshot", value: "new" }]],
  );
  buffer.snapshot("b", "discard");
  buffer.dispose();
  buffer.dispose();
  buffer.discard();
  frames[2].flush();
  assert.equal(frames[2].stops, 1);
  assert.equal(buffer.snapshot("a", "dead"), false);
  assert.equal(buffer.complete("b", "dead"), false);
  assert.equal(buffer.cancel("c"), false);
  assert.equal(batches.length, 2);
  assert.equal(frames.length, 3);
});

test("capacity flushes without losing lanes and evicts only the oldest terminal guards", () => {
  const { buffer, batches, frames } = harness({ maxPending: 2, maxClosed: 2 });
  buffer.snapshot("a", 1);
  buffer.snapshot("a", 2);
  assert.equal(batches.length, 0);
  buffer.snapshot("b", 3);
  assert.equal(frames[0].stops, 1);
  assert.deepEqual(
    [...batches[0].values()].map((v) => v.value),
    [2, 3],
  );
  buffer.complete("a", 4);
  buffer.cancel("b");
  buffer.complete("c", 5);
  assert.equal(buffer.snapshot("b", 6), false);
  assert.equal(buffer.snapshot("c", 7), false);
  assert.equal(buffer.snapshot("a", 8), true);
  buffer.flush();
  assert.equal(batches[4].get("a").value, 8);
  for (const option of ["maxPending", "maxClosed"])
    for (const value of [
      0,
      -1,
      1.5,
      NaN,
      Infinity,
      Number.MAX_SAFE_INTEGER + 1,
    ])
      assert.throws(() => harness({ [option]: value }), RangeError);
});

test("a synchronous scheduler and reentrant publisher cannot strand or overwrite a batch", () => {
  const entries = [];
  let stops = 0;
  const buffer = createLiveBuffer(
    (batch) => {
      entries.push(...batch.keys());
      if (batch.has("a")) {
        assert.equal(buffer.snapshot("a", "late"), false);
        buffer.snapshot("b", "second");
      }
    },
    {
      schedule(flush) {
        flush();
        return () => stops++;
      },
    },
  );
  buffer.complete("a", "first");
  buffer.snapshot("c", "third");
  buffer.flush();
  assert.deepEqual(entries, ["a", "b", "c"]);
  assert.equal(stops, 2);
});

test("default scheduler also works with no DOM or animation frame", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { buffer, batches } = harness({ schedule: undefined });
  buffer.snapshot("a", "first");
  t.mock.timers.tick(15);
  assert.equal(batches.length, 0);
  t.mock.timers.tick(1);
  assert.equal(batches.length, 1);
});

test("frame and fallback timer race safely as a tab changes visibility", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames = [];
  const cancelled = [];
  const document = { hidden: false };
  const mocks = {
    document,
    requestAnimationFrame: (fn) => frames.push(fn) - 1,
    cancelAnimationFrame: (id) => cancelled.push(id),
  };
  for (const [key, value] of Object.entries(mocks)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    });
  }
  const { buffer, batches } = harness({ schedule: undefined });
  buffer.snapshot("a", "frame");
  frames[0]();
  assert.equal(batches.length, 1);
  assert.deepEqual(cancelled, [0]);
  buffer.snapshot("a", "suspended");
  document.hidden = true;
  t.mock.timers.tick(99);
  assert.equal(batches.length, 1);
  t.mock.timers.tick(1);
  assert.equal(batches[1].get("a").value, "suspended");
  assert.deepEqual(cancelled, [0, 1]);
  buffer.snapshot("a", "hidden");
  assert.equal(frames.length, 2);
  frames[1]();
  t.mock.timers.tick(15);
  assert.equal(batches.length, 2);
  t.mock.timers.tick(1);
  assert.equal(batches[2].get("a").value, "hidden");
  buffer.snapshot("a", "discard");
  buffer.dispose();
  t.mock.timers.tick(200);
  assert.equal(batches.length, 3);
});
