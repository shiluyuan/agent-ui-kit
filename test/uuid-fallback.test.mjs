import test from "node:test";
import assert from "node:assert/strict";
import { createAction, createFollowupQueue } from "../dist/core/index.js";

function setCrypto(t, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "crypto", original);
    else delete globalThis.crypto;
  });
}

function queueFor(t, submit) {
  const queue = createFollowupQueue({
    sessionId: "s", queueId: "q", revision: 1, paused: false, complete: true, items: [],
  }, { submit });
  t.after(() => queue.dispose());
  return queue;
}

test("actions prefer native UUIDs when available", async (t) => {
  const native = "01234567-0123-4567-89ab-0123456789ab";
  setCrypto(t, { randomUUID() { return native; } });
  const submit = createAction(() => {});
  const ids = [];
  assert.ok(await submit("open", (id) => { ids.push(id); }, false));
  assert.deepEqual(ids, [native]);
});

test("Web Crypto fallback sets v4 and variant bits and preserves the ID on retry", async (t) => {
  let calls = 0;
  setCrypto(t, { getRandomValues(bytes) {
    assert.equal(bytes.length, 16);
    return bytes.fill(calls++ === 0 ? 255 : 0);
  } });
  const submit = createAction(() => {});
  const ids = [];
  assert.equal(await submit("send", (id) => { ids.push(id); throw Error("offline"); }, false), false);
  assert.ok(await submit("send", (id) => { ids.push(id); }, false));
  const queue = queueFor(t, (command) => { ids.push(command.clientRequestId); });
  assert.ok(queue.dispatch({ type: "pause" }, 1));
  assert.equal(calls, 2);
  assert.deepEqual(ids, [
    "ffffffff-ffff-4fff-bfff-ffffffffffff",
    "ffffffff-ffff-4fff-bfff-ffffffffffff",
    "00000000-0000-4000-8000-000000000000",
  ]);
});

test("no secure randomness rejects actions and queue changes before calling the host", async (t) => {
  setCrypto(t, undefined);
  const states = [];
  let calls = 0;
  const submit = createAction((s) => states.push(s));
  assert.equal(await submit("open", () => { calls++; }, false), false);
  assert.equal(states.at(-1).status, "error");
  assert.match(states.at(-1).error, /secure randomness/);
  const queue = queueFor(t, () => { calls++; });
  assert.equal(queue.dispatch({ type: "pause" }, 1), false);
  assert.equal(queue.getSnapshot().status, "rejected");
  assert.equal(queue.getSnapshot().pending, undefined);
  assert.equal(calls, 0);
});
