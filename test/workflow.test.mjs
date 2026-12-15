import assert from "node:assert/strict";
import test from "node:test";
import {
  applyEvents, createCheckpoint, ProtocolError, replayEvents, restoreCheckpoint,
} from "@shiluyuan/agent-ui-kit/core";
import { projectWorkflowSnapshot } from "@shiluyuan/agent-ui-kit/adapters/workflow";

const context = {
  workflowId: "private-workflow", version: "private-version",
  runId: "public-run", activityId: "plan", title: "Build",
};
function snapshot(revision, status, steps, cancelled = false) {
  return {
    schemaVersion: 1, id: context.workflowId, version: context.version,
    revision, status, cancelled,
    steps: steps.map((step, index) => ({
      id: "private-step-" + index,
      status: step,
      operationId: "private-operation",
      dependsOn: index === 2 ? ["private-step-0", "private-step-1"] : [],
      ...(step === "succeeded" && { resultRef: "private-artifact" }),
    })),
  };
}
const first = snapshot(1, "running", ["running", "running", "pending"]);
const uncertain = snapshot(3, "unconfirmed", ["succeeded", "unconfirmed", "blocked"]);
const recovered = snapshot(4, "running", ["succeeded", "succeeded", "running"]);
const last = snapshot(5, "succeeded", ["succeeded", "succeeded", "succeeded"]);
const project = (next, previous) => projectWorkflowSnapshot(next, { ...context, previous });
const frame = (draft, sequence) => ({
  ...draft, sequence, version: 1, id: "ui-" + sequence, sessionId: "session",
  createdAt: "2026-01-01T00:00:00Z",
});

test("workflow snapshots update one plan through interruption, recovery and replay", () => {
  const events = [
    { type: "run.started", data: {}, runId: context.runId },
    ...project(first),
    ...project(uncertain, first),
    ...project(recovered, uncertain),
    ...project(last, recovered),
    { type: "run.status", data: { status: "succeeded" }, runId: context.runId },
  ].map((draft, i) => frame(draft, i + 1));
  assert.doesNotMatch(JSON.stringify(events), /private|operationId|resultRef|dependsOn/);
  const pause = events[2].data;
  assert.equal(pause.status, "interrupted");
  assert.equal(pause.completed, 1);
  assert.deepEqual(pause.steps.map(s => s.status), ["succeeded", "pending", "skipped"]);
  assert.match(pause.steps[1].label, /unconfirmed/);
  assert.match(pause.steps[2].label, /blocked/);
  const partial = replayEvents("session", events.slice(0, 3));
  const state = applyEvents(
    restoreCheckpoint("session", createCheckpoint(partial)), events.slice(3).reverse(),
  );
  assert.equal(state.entries.size, 1);
  const [entry] = state.entries.values();
  assert.equal(entry.kind, "activity");
  assert.equal(entry.value.revision, 5);
  assert.equal(entry.value.completed, 3);
  assert.equal(entry.value.total, 3);
  assert.equal(entry.value.status, "succeeded");
  assert.deepEqual(entry.value.steps.map(s => s.id), ["step-1", "step-2", "step-3"]);
  assert.deepEqual(replayEvents("session", events).entries, state.entries);
  assert.throws(() => applyEvents(state, [
    frame(project({ ...last, revision: 6 })[0], 7),
  ]), /after closure/);
});

test("workflow projection ignores duplicate, delayed and unrelated snapshots, rejects conflicts", () => {
  assert.deepEqual(project(first, last), []);
  assert.deepEqual(project(last, structuredClone(last)), []);
  assert.deepEqual(project({ ...first, version: "other" }), []);
  assert.deepEqual(project({ ...first, id: "other" }), []);
  assert.throws(() => project(last, { ...first, id: "other" }), ProtocolError);
  assert.throws(() => project({ ...last, revision: 1 }, first), ProtocolError);
  assert.throws(() => project({ ...first, revision: 6 }, last), ProtocolError);
  assert.throws(() => project({ ...first, revision: 6 }, recovered), ProtocolError);
  assert.throws(() => project({ ...last, steps: [...last.steps].reverse() }, first), ProtocolError);
});

test("workflow terminal status and cancellation require confirmed receipts", () => {
  const cancelling = snapshot(2, "cancelling", ["running", "cancelled", "cancelled"], true);
  const cancelled = snapshot(3, "cancelled", ["succeeded", "cancelled", "cancelled"], true);
  const failed = snapshot(2, "failed", ["succeeded", "failed", "blocked"]);
  assert.equal(project(cancelling, first)[0].data.status, "running");
  assert.equal(project(cancelled, cancelling)[0].data.status, "cancelled");
  assert.equal(project(failed, first)[0].data.status, "failed");
  const [event] = projectWorkflowSnapshot(failed, {
    ...context, label: (id, status) => id.endsWith("1") ? "Compile" : status,
  });
  assert.equal(event.data.steps[1].label, "Compile");
  assert.doesNotMatch(JSON.stringify(event), /private/);
});

test("workflow limits and invalid snapshots fail before publishing an event", () => {
  const max = snapshot(Number.MAX_SAFE_INTEGER, "succeeded", Array(512).fill("succeeded"));
  assert.equal(project(max)[0].data.total, 512);
  for (const value of [
    { ...first, revision: 0 },
    { ...max, revision: max.revision + 1 },
    { ...first, schemaVersion: 2 },
    { ...first, steps: [first.steps[0], first.steps[0]] },
    { ...first, status: "succeeded" },
    { ...first, steps: [] },
    { ...first, cancelled: "false" },
    snapshot(1, "running", ["__proto__"]),
    snapshot(1, "succeeded", ["blocked"]),
    snapshot(1, "running", Array(513).fill("pending")),
  ]) assert.throws(() => project(value), ProtocolError);
  assert.throws(() => projectWorkflowSnapshot(first, { ...context, runId: null }), ProtocolError);
  assert.throws(() => projectWorkflowSnapshot(first, { ...context, label: () => "" }), ProtocolError);
});
