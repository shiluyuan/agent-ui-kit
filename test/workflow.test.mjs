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

function gated(revision, status, stepStatus, approval, cancelled = false) {
  const plan = snapshot(revision, status, ["succeeded", stepStatus, "skipped"], cancelled);
  plan.steps[1].dependsOn = [plan.steps[0].id];
  plan.steps[2].dependsOn = [plan.steps[0].id];
  plan.steps[1].approval = approval;
  return { ...plan, planVersion: 2, planHash: "a1".repeat(32) };
}
const waiting = gated(2, "running", "pending", "pending");
const admitted = gated(3, "running", "running", "approved");
const denied = gated(3, "cancelled", "cancelled", "denied");
const complete = gated(5, "succeeded", "succeeded", "approved");

test("v2 approvals, non-selected branches and recovery replay on a single public plan", () => {
  const lost = gated(4, "unconfirmed", "unconfirmed", "approved");
  const events = [
    { type: "run.started", data: {}, runId: context.runId },
    ...project(waiting),
    ...project(admitted, waiting),
    ...project(lost, admitted),
    ...project(complete, lost),
    { type: "run.status", data: { status: "succeeded" }, runId: context.runId },
  ].map((draft, i) => frame(draft, i + 1));
  assert.doesNotMatch(JSON.stringify(events), /private|operationId|resultRef|planHash|a1a1|dependsOn/);
  const paused = replayEvents("session", events.slice(0, 2));
  const [entry] = paused.entries.values();
  assert.equal(entry.value.status, "running");
  assert.deepEqual(entry.value.steps[1], {
    id: "step-2", label: "Step 2 (awaiting approval)", status: "pending",
  });
  assert.equal(entry.value.steps[2].status, "skipped");
  assert.equal(events[3].data.status, "interrupted");
  const state = applyEvents(restoreCheckpoint("session", createCheckpoint(paused)), events.slice(2));
  assert.deepEqual(state.entries, replayEvents("session", events).entries);
  assert.equal(state.entries.size, 1);
  const [final] = state.entries.values();
  assert.equal(final.value.status, "succeeded");
  assert.equal(final.value.completed, 2);
  assert.equal(final.value.total, 3);
  assert.deepEqual(project(complete, structuredClone(complete)), []);
  assert.deepEqual(project(waiting, complete), []);
  assert.equal(project(complete, waiting).length, 1);
});

test("v2 denial and cancellation remain distinct, including cancellation after admission", () => {
  const report = project(denied, waiting)[0].data;
  assert.equal(report.status, "cancelled");
  assert.deepEqual(report.steps[1], {
    id: "step-2", label: "Step 2 (denied)", status: "cancelled",
  });
  const cancelled = gated(3, "cancelled", "cancelled", undefined, true);
  for (const stopReason of [undefined, "deadline", "step-limit", "cost-limit"]) {
    const [event] = project({ ...cancelled, stopReason }, waiting);
    assert.equal(event.data.steps[1].label, "Step 2");
    assert.doesNotMatch(JSON.stringify(event), /stopReason|deadline|cost-limit|step-limit/);
  }
  assert.equal(project(gated(4, "cancelled", "cancelled", "approved", true), admitted).length, 1);
  const [localized] = projectWorkflowSnapshot(waiting, {
    ...context, label: (_, status, approval) => approval === "pending" ? "待审批" : status,
  });
  assert.equal(localized.data.steps[1].label, "待审批");
});

test("v2 rejects malformed control state, changed plans and conflicting approval histories", () => {
  const v1 = snapshot(1, "running", ["succeeded", "pending", "pending"]);
  const v2 = { ...v1, planVersion: 2, planHash: waiting.planHash, revision: 2 };
  const stopped = { ...gated(4, "cancelled", "cancelled", undefined, true), stopReason: "deadline" };
  for (const value of [
    { ...v2, planVersion: 1 }, { ...v2, planVersion: 3 }, { ...v2, planVersion: undefined },
    { ...v2, planHash: undefined }, { ...v2, planHash: "a".repeat(63) },
    { ...v2, planHash: "x".repeat(64) }, { ...v2, stopReason: "deadline" },
    { ...v2, cancelled: true, status: "cancelling", stopReason: "other" },
    snapshot(1, "succeeded", ["skipped"]),
    { ...v1, steps: [{ id: "read", status: "pending", approval: "pending" }] },
    gated(3, "running", "pending", "approved"), gated(3, "running", "pending", "other"),
    gated(3, "running", "running", "pending"), gated(3, "failed", "failed", "denied"),
    gated(3, "succeeded", "skipped", "approved"),
  ]) assert.throws(() => project(value), ProtocolError);

  for (const [next, previous] of [
    [v2, v1], [{ ...v1, revision: 3 }, v2],
    [{ ...admitted, planHash: "b2".repeat(32) }, waiting],
    [gated(2, "running", "pending", undefined), waiting],
    [gated(3, "running", "running", undefined), waiting],
    [gated(4, "running", "pending", "pending"), admitted],
    [gated(4, "running", "running", undefined), admitted],
    [gated(4, "cancelled", "cancelled", "denied"), admitted],
    [gated(5, "succeeded", "succeeded", undefined), admitted],
    [gated(5, "running", "running", "approved"), gated(4, "unconfirmed", "unconfirmed", "approved")],
    [{ ...stopped, stopReason: "step-limit" }, stopped],
    [{ ...v2, revision: 4 }, gated(2, "running", "pending", undefined)],
  ]) assert.throws(() => project(next, previous), ProtocolError);
});
