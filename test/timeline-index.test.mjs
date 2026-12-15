import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEvents, createCheckpoint, pendingEntries, replayEvents, restoreCheckpoint,
  selectInbox, selectTimeline,
} from "../dist/core/index.js";
import { id, seal } from "./support/scenario.mjs";

const msg = (i, text = String(i)) => ({ messageId: String(i), role: "assistant", text });
const prompt = {
  requestId: "p", title: "Permit?",
  options: [{ id: "yes", label: "Yes", scope: "once", effect: "allow" }],
};
const task = {
  taskId: "task", title: "Track", status: "queued", revision: 1,
  originMessageId: "live", originRunId: "chat",
};
const options = { limit: 3 };
const routed = { display: { approvals: "host" } };
const ids = view => view.rows.map(row => row.entry.id);

test("streamed pages match cold selection, retain earlier prompts and use the latest body", () => {
  const events = seal([
    ["approval.requested", prompt],
    ...Array.from({ length: 2500 }, (_, i) => ["message.completed", msg(i), "r" + (i % 20)]),
    ["task.linked", task, null],
    ["message.delta", msg("live", "a")],
    ["message.delta", msg("live", "b")],
    ["message.snapshot", msg("live", "abc")],
    ["message.completed", msg("live", "end")],
    ["approval.resolved", { requestId: "p", optionId: "yes" }],
  ]);
  let state = replayEvents(id, events.slice(0, -4));
  const first = selectTimeline(state, options);
  assert.deepEqual(ids(first), ["p", "2498", "2499", "live", "task"]);
  const expanded = { ...options, fromKey: first.previousPageKey };
  assert.deepEqual(ids(selectTimeline(state, expanded)), ["p", "2495", "2496", "2497", "2498", "2499", "live", "task"]);
  const old = state;
  for (const e of events.slice(-4)) {
    assert.equal(pendingEntries(state).length, 1);
    state = applyEvents(state, [e]);
    for (const opts of [options, expanded]) {
      const current = selectTimeline(state, opts);
      assert.deepEqual(current, selectTimeline({ ...state }, opts));
      assert.deepEqual(selectInbox(state, routed), selectTimeline({ ...state }, routed).inbox);
    }
  }
  assert.equal(pendingEntries(state).length, 0);
  assert.equal(selectInbox(state, routed).length, 0);
  assert.equal(selectTimeline(old, options).rows.at(-2).entry.text, "a");
  assert.equal(selectTimeline(state, options).rows.at(-2).entry.text, "end");
  const restored = restoreCheckpoint(id, createCheckpoint(state));
  assert.deepEqual(ids(selectTimeline(restored, options)), ["2498", "2499", "live", "task"]);
});

test("phase changes, mixed batches, routing and child visibility invalidate reused layouts", () => {
  const events = seal([
    ["run.started", { parentRunId: "root" }],
    ["approval.requested", prompt],
    ["message.delta", { ...msg("live", "draft"), phase: "commentary" }],
    ["message.delta", { ...msg("live", "final"), phase: "final_answer" }],
    ["message.completed", msg("live", "done")],
    ["run.status", { status: "succeeded" }],
  ]);
  const compact = { limit: 1, display: { commentary: "hidden" } };
  const draft = replayEvents(id, events.slice(0, 3));
  assert.deepEqual(ids(selectTimeline(draft, compact)), ["p"]);
  const next = applyEvents(draft, [events[3]]);
  assert.deepEqual(ids(selectTimeline(next, compact)), ["p", "live"]);
  assert.deepEqual(ids(selectTimeline(next, { preset: "compact" })), ["p"]);
  assert.deepEqual(ids(selectTimeline(next, routed)), ["live"]);
  assert.equal(selectInbox(next, routed)[0].id, "p");
  selectTimeline(next, compact);
  const end = applyEvents(next, events.slice(4));
  assert.deepEqual(ids(selectTimeline(end, compact)), ["live"]);
  assert.equal(selectInbox(end, routed).length, 0);
  assert.equal(pendingEntries(next).length, 1);
});
