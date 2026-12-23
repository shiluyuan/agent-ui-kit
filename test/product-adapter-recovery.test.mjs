import assert from "node:assert/strict";
import test from "node:test";
import {
  projectLoomArtifact,
  projectLoomEvent,
} from "@shiluyuan/agent-ui-kit/adapters/loom";
import { createMriTurnAdapter } from "@shiluyuan/agent-ui-kit/adapters/mri";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";

function replay(drafts) {
  const events = drafts.map((draft, i) => ({
    ...draft,
    version: 1,
    id: "event-" + i,
    sequence: i + 1,
    sessionId: "session",
    createdAt: "2026-01-01T00:00:00Z",
  }));
  const state = replayEvents("session", events);
  return { run: state.runs.get("run"), rows: [...state.entries.values()] };
}

const loom = { organizationId: "org", taskId: "task", runId: "run" };
const project = (sequence, type, payload = {}) =>
  projectLoomEvent(
    { ...loom, sequence, id: "row-" + sequence, type, payload },
    loom,
  );

test("Loom permission receipts do not imply approval or publish file patches", () => {
  const item = { type: "fileChange", changes: [{ path: "private" }] };
  const toolCallId = "edit";
  const drafts = [
    ...project(1, "run.started"),
    ...project(2, "runtime.capabilities", { permissions: true }),
    ...project(3, "tool.started", { toolCallId, name: item.type, input: item }),
    ...project(4, "interaction.resolved", { id: "permission" }),
    ...project(5, "file.changed", { id: toolCallId, changes: item.changes }),
    ...project(6, "tool.completed", {
      toolCallId,
      result: item,
      status: "declined",
    }),
    ...project(7, "run.completed", { output: "Done" }),
  ];
  const { rows, run } = replay(drafts);
  assert.deepEqual(run.capabilities.enabled, ["approval"]);
  assert.deepEqual(
    rows.map((r) => r.kind),
    ["tool", "message"],
  );
  assert.equal(rows[0].status, "denied");
  assert.doesNotMatch(JSON.stringify(drafts), /private/);
});

test("Loom cancels only on the run receipt and preserves committed file metadata", () => {
  const pending = [
    ...project(1, "run.started"),
    {
      type: "approval.requested",
      runId: "run",
      data: {
        requestId: "check",
        title: "Allow edit?",
        options: [{ id: "no", label: "Deny", effect: "deny", scope: "once" }],
      },
    },
    ...project(2, "task.cancel_requested"),
  ];
  const before = replay(pending);
  assert.equal(before.run.status, "running");
  assert.equal(before.rows[0].status, "pending");
  const file = projectLoomArtifact(
    {
      kind: "artifact",
      organizationId: "org",
      id: "report",
      version: 2,
      data: { name: "Report", mimeType: "text/plain", content: "private" },
    },
    loom,
  );
  const drafts = [...pending, ...project(3, "run.cancelled"), ...file, ...file];
  const { rows, run } = replay(drafts);
  assert.equal(run.status, "cancelled");
  assert.equal(rows[0].status, "expired");
  assert.equal(rows.length, 2);
  assert.equal(rows[1].kind, "artifact");
  assert.equal(rows[1].value.version, 2);
  assert.doesNotMatch(JSON.stringify(drafts), /private/);
});

const mri = {
  projectId: "p",
  sessionId: "session",
  turnId: "turn",
  runId: "run",
};
const row = (id, kind, data = {}) => ({
  id,
  kind,
  project: "p",
  data: { turn: "turn", ...data },
});

test("MRI keeps the first visible name for a tool whose executor uses another alias", () => {
  const input = { runtimeCall: "native", name: "Compute", text: "private" };
  const execution = { runtimeCall: "native", call: "host", name: "Worker" };
  const history = [
    row(1, "turn.started"),
    row(2, "tool.input.delta", input),
    row(3, "tool.input.completed", input),
    row(5, "tool.started", execution),
    row(6, "tool.progress", { call: "host", message: "Working" }),
    row(8, "tool.failed", { call: "host", name: "Worker", message: "private" }),
    row(9, "turn.failed", { reason: "cancelled" }),
  ];
  for (const includeToolDetails of [true, false]) {
    const adapt = () => createMriTurnAdapter({ ...mri, includeToolDetails });
    const drafts = [...history.slice(0, 5), ...history.slice(2)].flatMap(
      adapt(),
    );
    assert.deepEqual(drafts, history.flatMap(adapt()));
    if (!includeToolDetails)
      assert.doesNotMatch(JSON.stringify(drafts), /private|Compute/);
    const { rows, run } = replay(drafts);
    assert.equal(run.status, "cancelled");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, includeToolDetails ? "Compute" : "Worker");
    assert.equal(rows[0].id, "native");
    assert.equal(rows[0].status, "failed");
    assert.equal(rows[0].progress.message, "Working");
  }
});

test("MRI can finish a tool first seen in a progress update", () => {
  const drafts = [
    row(1, "turn.started"),
    row(2, "tool.progress", { call: "host", message: "Reading" }),
    row(3, "tool.completed", { call: "host", name: "Read" }),
    row(4, "turn.done", { text: "Done" }),
  ].flatMap(createMriTurnAdapter(mri));
  const { rows } = replay(drafts);
  assert.equal(rows[0].status, "succeeded");
  assert.equal(rows[0].progress.message, "Reading");
});
