import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEvents, applyHistoryEvents, createCheckpoint, createHistoryIndex, pendingEntries,
  replayEvents, restoreCheckpoint, restoreHistoryPage, ResyncRequired, selectTimeline,
} from "../dist/core/index.js";
import { id, seal } from "./support/scenario.mjs";

const message = (i, text = "note " + i) => ({
  role: "assistant", messageId: "m" + i, text,
});
const old = {
  requestId: "old", title: "Permit?",
  options: [{ id: "yes", label: "Yes", effect: "allow", scope: "once" }],
};
const rows = [
  ["run.started", {}, "parent"],
  ["run.started", { parentRunId: "parent" }],
  ["approval.requested", old],
  ["interaction.requested", { requestId: "q", title: "Ask", questions: [
    { id: "why", prompt: "Why?", kind: "text", required: true },
  ] }],
  ["message.completed", message("origin"), null],
  ["task.linked", {
    taskId: "task", revision: 1, title: "Report", status: "running",
    originMessageId: "morigin", originRunId: "chat", currentRunId: "chat",
  }, null],
  ["tool.started", { callId: "busy", name: "Lookup" }],
  ["message.delta", message("live", "prefix")],
  ["terminal.output", { terminalId: "shell", mode: "snapshot", truncated: false, text: "hidden prefix" }],
  ...Array.from({ length: 17 }, (_, i) => ["message.completed", message(i)]),
];
const original = replayEvents(id, seal(rows));
const index = createHistoryIndex(original);
const load = options => restoreHistoryPage(id, JSON.parse(JSON.stringify(index.page(options))));
const batch = (...extra) => ({ after: original.sequence, events: seal([...rows, ...extra]).slice(rows.length) });

test("bounded pages keep early requests, live content, origin links and run context", () => {
  const view = load({ limit: 3 });
  assert.equal(view.state.sequence, original.sequence);
  assert.equal(view.hasLater, false);
  assert.equal(view.total, original.entries.size);
  assert.deepEqual(view.keys, [...original.entries.keys()].slice(-3));
  assert.deepEqual([...view.state.entries.values()].map(e => e.id),
    ["old", "q", "morigin", "task", "busy", "mlive", "m14", "m15", "m16"]);
  assert.deepEqual(pendingEntries(view.state), pendingEntries(original));
  assert.deepEqual(view.state.runs, original.runs);
  assert.deepEqual(selectTimeline(view.state).rows.map(r => r.entry.id),
    ["old", "q", "morigin", "task", "busy", "mlive", "m14", "m15", "m16"]);
  assert.doesNotMatch(JSON.stringify(index.page({ limit: 3 })), /hidden prefix/);
  const updated = batch(
    ["message.delta", message("live", " tail")],
    ["approval.resolved", { requestId: "old", optionId: "yes" }],
    ["tool.completed", { callId: "busy", name: "Lookup", status: "succeeded" }],
  );
  const live = applyHistoryEvents(view, updated);
  const full = applyEvents(original, updated.events);
  assert.equal(live.earlier.through, full.sequence);
  assert.deepEqual(pendingEntries(live.state).map(e => e.id), ["q"]);
  assert.equal(pendingEntries(view.state).length, 2);
  for (const [key, entry] of live.state.entries) assert.deepEqual(entry, full.entries.get(key));
  assert.throws(() => restoreHistoryPage(id, index.page(), live.state.sequence), ResyncRequired);
});

test("cursor traversal is lossless with repeated context, and references are directly addressable", () => {
  let view = load({ limit: 4 });
  const collected = [...view.keys];
  while (view.earlier) {
    view = load({ limit: 4, before: view.earlier });
    assert.equal(view.hasLater, true);
    collected.unshift(...view.keys);
  }
  assert.deepEqual(collected, [...original.entries.keys()]);
  for (const key of collected) {
    const jumped = load({ limit: 1, aroundKey: key });
    assert.deepEqual(jumped.keys, [key]);
    assert.deepEqual(jumped.state.entries.get(key), original.entries.get(key));
  }
  const empty = createHistoryIndex(replayEvents(id, []));
  assert.equal(restoreHistoryPage(id, empty.page()).total, 0);
});

test("partial states cannot be promoted or updated across a missing baseline", () => {
  const view = load({ limit: 1 });
  for (const state of [view.state, { ...view.state }, structuredClone(view.state)]) {
    assert.throws(() => createCheckpoint(state), ResyncRequired);
    assert.throws(() => createHistoryIndex(state), ResyncRequired);
    assert.throws(() => applyEvents(state, []), ResyncRequired);
  }
  assert.throws(() => restoreCheckpoint(id, index.page()), ResyncRequired);
  const missing = batch(
    ["message.delta", message("live", " should roll back")],
    ["terminal.output", { terminalId: "shell", mode: "delta", truncated: false, text: "lost prefix" }],
  );
  assert.throws(() => applyHistoryEvents(view, missing), ResyncRequired);
  assert.throws(() => applyHistoryEvents(view, batch(["message.delta", message(3, "new")])), ResyncRequired);
  assert.throws(() => applyHistoryEvents(view, { after: 0, events: [] }), ResyncRequired);
  assert.equal([...view.state.entries.values()].find(e => e.id === "mlive").text, "prefix");
});

test("foreign, stale or corrupted pages and cursors fail closed", () => {
  const page = index.page({ limit: 3 });
  const { earlier } = restoreHistoryPage(id, page);
  for (const before of [
    { ...earlier, sessionId: "other" },
    { ...earlier, through: 0 },
    { ...earlier, beforeKey: "unknown" },
  ]) assert.throws(() => index.page({ before }), ResyncRequired);
  assert.throws(() => index.page({ limit: 0 }), RangeError);
  assert.throws(() => index.page({ aroundKey: "missing" }), ResyncRequired);
  assert.throws(() => restoreHistoryPage("other", page), ResyncRequired);
  for (const patch of [
    { basis: [{}] }, { total: -1 }, { start: 5.5 }, { keys: [] },
    { keys: ["missing"] }, { keys: page.keys.toReversed() }, { version: 2 },
  ]) assert.throws(() => restoreHistoryPage(id, { ...page, ...patch }), ResyncRequired);
});

test("late parents and the latest closed run retain their original order", () => {
  const full = replayEvents(id, seal([
    ["run.started", { parentRunId: "parent" }, "child"],
    ["run.started", {}, "sibling"],
    ["run.started", {}, "parent"],
    ["message.completed", message(7), "child"],
    ["run.started", {}, "latest"],
    ["run.status", { status: "failed" }, "latest"],
  ]));
  const view = restoreHistoryPage(id, createHistoryIndex(full).page({ limit: 1 }));
  assert.deepEqual([...view.state.runs], [...full.runs]);
});
