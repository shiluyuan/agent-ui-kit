import assert from "node:assert/strict";
import test from "node:test";
import {
  createCheckpoint, pendingEntries, replayEvents, restoreCheckpoint,
} from "../dist/core/index.js";
import { projectMausEvent } from "../dist/adapters/openmausbot.js";
import { id, seal } from "./support/scenario.mjs";

const gate = { threadId: "private-thread", turnId: "private-turn", botId: "a", publicThreadId: "chat-a" };
const input = extra => ({ threadId: gate.threadId, turnId: gate.turnId, ...extra });
const project = (frame, revision, extra) => projectMausEvent(input(frame), {
  runId: "chat", observations: { ...gate, revision, ...extra },
});
const restore = drafts => {
  assert.doesNotMatch(JSON.stringify(drafts), /private/);
  const state = replayEvents(id, seal(drafts.map(d => [d.type, d.data, d.runId])));
  const restored = restoreCheckpoint(id, createCheckpoint(state));
  assert.deepEqual(restored.entries, state.entries);
  return restored;
};
const permit = {
  kind: "permission",
  data: { requestId: "p", title: "Permit?", options: [
    { id: "y", label: "Yes", effect: "allow", scope: "once" },
  ] },
};
const question = {
  kind: "question",
  data: { requestId: "q", title: "Destination", questions: [
    { id: "where", prompt: "Where?", kind: "text", required: true },
  ] },
};

test("17 optional OpenMausBot observations require host association, publish bounded fields and restore", () => {
  const cases = [
    [{ type: "session.started", rebuilt: true, sessionId: "private" }],
    [{ type: "turn.wait_started", position: 2, resource: "private" }],
    [{ type: "turn.wait_ended", outcome: "parked", waitedMs: 200, holder: { name: "private" } }],
    [{ type: "turn.retrying", attempt: 2, delayMs: 42, reason: "private" }],
    [{ type: "request.opened", requestId: "p", requestType: "permission", summary: "private" }, { request: permit }],
    [{ type: "request.opened", requestId: "q", requestType: "question", questions: "private" }, { request: question }],
    [{ type: "request.resolved", requestId: "p", behavior: "deny", source: "timeout" }, { request: permit }],
    [{ type: "request.resolved", requestId: "q", behavior: "answer", source: "user" },
      { request: { ...question, answers: { where: "Home" } } }],
    [{ type: "subagent.started", agentId: "kid", prompt: "private" }],
    [{ type: "subagent.updated", agentId: "kid", liveText: "private" }],
    [{ type: "subagent.completed", agentId: "kid", status: "done", output: "private" }],
    [{ type: "thread.token-usage.updated", input: 120, output: 4 }],
    [{ type: "context.compacted" }],
    [{ type: "context.summarizing", active: true }],
    [{ type: "cap.exhausted", handoffPath: "/private" }],
    [{ type: "runtime.error", terminal: true, message: "private" }],
    [{ type: "item.updated", itemId: "thing", itemType: "tool", title: "private" }, { publicToolTitle: "Check" }],
  ];
  const drafts = cases.flatMap(([frame, extra], i) => {
    assert.deepEqual(projectMausEvent(input(frame), { runId: "chat" }), []);
    assert.deepEqual(project({ ...frame, botId: "b" }, i + 1, extra), []);
    const result = project(frame, i + 1, extra);
    assert.equal(result.length, 1, frame.type);
    return result;
  });
  const state = restore(drafts);
  assert.equal(pendingEntries(state).length, 0);
  const entries = [...state.entries.values()];
  assert.equal(entries.find(e => e.kind === "delegation").value.status, "succeeded");
  assert.equal(entries.find(e => e.kind === "interaction").status, "answered");
  assert.equal(entries.find(e => e.kind === "approval").reason, "timeout");
  assert.equal(entries.find(e => e.kind === "usage").runId, null);
  assert.equal(entries.find(e => e.kind === "usage").value.mode, "cumulative");
  assert.equal(entries.find(e => e.kind === "extension" && e.value.kind === "wait").value.payload.waiting, false);
});

test("Maus requests cannot infer authority, options, or an answer from a native signal", () => {
  const opened = { type: "request.opened", requestId: "p", requestType: "permission" };
  assert.deepEqual(project(opened, 1), []);
  assert.deepEqual(project(opened, 1, { request: question }), []);
  const resolved = { type: "request.resolved", requestId: "p", source: "user", behavior: "deny" };
  assert.deepEqual(project(resolved, 2, { request: { ...permit, optionId: "y" } }), []);
  assert.deepEqual(project({ ...resolved, requestId: "q", behavior: "answer" }, 2, { request: question }), []);
  const mode = { ...resolved, behavior: "allow" };
  const state = restore([
    ...project(opened, 1, { request: permit }),
    ...project(mode, 2, { request: { ...permit, optionId: "y" } }),
  ]);
  assert.equal([...state.entries.values()][0].status, "resolved");
});

test("Maus terminal usage excludes cache reads, keeps cost separate and preserves interruption", () => {
  const frame = {
    type: "turn.completed", ok: false, stopReason: "interrupted", cost: 0.1,
    usage: { input: 50, cachedInput: 20, output: 2 }, modelUsage: { private: true },
  };
  for (const bad of [{ threadId: "different" }, { turnId: "other" }, { botId: "b" }])
    assert.deepEqual(project({ ...frame, ...bad }, 1), []);
  const state = restore(project(frame, 1));
  assert.equal(state.runs.get("chat").status, "interrupted");
  const [usage, cost] = [...state.entries.values()];
  assert.equal(usage.value.scope, "run");
  assert.deepEqual(usage.value.counts, { input: "30", cacheRead: "20", output: "2" });
  assert.equal(cost.value.payload.reportedCost, 0.1);
  const invalid = { ...frame, usage: { input: 1, cachedInput: 2, output: 0 }, cost: Infinity };
  assert.deepEqual(project(invalid, 2).map(d => d.type), ["run.status"]);
});
