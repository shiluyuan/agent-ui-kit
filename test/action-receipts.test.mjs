import { test } from "node:test";
import assert from "node:assert/strict";
import { createAction } from "@shiluyuan/agent-ui-kit/core";

function setup(t, timeout = 100) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states = [], ids = [];
  const perform = createAction((next) => states.push(next), timeout);
  const submit = (id) => { ids.push(id); };
  t.after(() => perform.dispose());
  return { states, ids, perform, submit, advance: (ms) => t.mock.timers.tick(ms) };
}

test("missing receipt never grants permission or retries by itself", async (t) => {
  const { states, ids, perform, submit, advance } = setup(t);
  const first = perform("allow", submit);
  assert.equal(await perform("deny", submit), false);
  assert.equal(await first, true);
  advance(99);
  assert.equal(states.at(-1).status, "accepted");
  assert.equal(await perform("allow", submit), false);
  advance(1);
  assert.equal(states.at(-1).status, "unconfirmed");
  advance(1000);
  assert.equal(ids.length, 1);
  assert.equal(await perform("deny", submit), false);
  assert.equal(await perform("allow", submit), true);
  assert.equal(ids[0], ids[1]);
  perform.reset();
  advance(1000);
  assert.equal(states.at(-1).status, "idle");
  assert.equal(await perform("allow", submit), true);
  assert.notEqual(ids[1], ids[2]);
});

test("a hung transport releases the awaiter, and a late failure cannot overwrite a retry", async (t) => {
  const { states, ids, perform, submit, advance } = setup(t);
  const transport = Promise.withResolvers();
  const hung = perform("answer", (id) => {
    submit(id);
    return transport.promise;
  });
  advance(100);
  assert.equal(await hung, false);
  assert.equal(states.at(-1).status, "unconfirmed");
  assert.equal(await perform("answer", submit), true);
  transport.reject(new Error("late rejection"));
  await Promise.resolve();
  assert.equal(states.at(-1).status, "accepted");
  assert.deepEqual(ids, [ids[0], ids[0]]);
  perform.dispose();
  advance(100);
  assert.equal(await perform("answer", submit), false);
  assert.equal(states.at(-1).status, "accepted");
});

test("host confirmation during transport retires the attempt and clears the deadline", async (t) => {
  const { states, perform, advance } = setup(t);
  const pending = Promise.withResolvers();
  const sent = perform("allow", () => pending.promise);
  perform.reset();
  assert.equal(await sent, false);
  pending.resolve();
  await Promise.resolve();
  advance(500);
  assert.deepEqual(states.map((x) => x.status), ["submitting", "idle"]);
});

test("explicit retry after a transient error and non-receipt actions retain their original semantics", async (t) => {
  const { states, ids, perform, submit, advance } = setup(t);
  assert.equal(await perform("send", (id) => {
    submit(id);
    throw new Error("offline");
  }, false), false);
  advance(500);
  assert.deepEqual(states.at(-1), { status: "error", error: "offline" });
  assert.equal(await perform("send", submit, false), true);
  assert.equal(states.at(-1).status, "idle");
  assert.equal(ids[0], ids[1]);
  await perform("send", submit, false);
  assert.notEqual(ids[1], ids[2]);
});
