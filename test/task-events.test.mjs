import assert from "node:assert/strict";
import {
  normalizeTaskStatus,
  projectTaskSnapshot,
} from "../dist/core/index.js";

assert.equal(normalizeTaskStatus("pending"), "queued");
assert.equal(normalizeTaskStatus("completed"), "succeeded");
assert.equal(normalizeTaskStatus("canceled"), "cancelled");
assert.equal(normalizeTaskStatus("private-state"), undefined);

const base = {
  taskId: "task-1",
  title: "Review study",
  status: "completed",
  revision: 3,
  summary: "Ready",
  currentRunId: "run-3",
};
const linked = projectTaskSnapshot(base, { runId: "run-3", linked: true });
assert.equal(linked.length, 1);
assert.equal(linked[0].type, "task.updated");
assert.deepEqual(linked[0].data, {
  taskId: "task-1",
  title: "Review study",
  revision: 3,
  status: "succeeded",
  summary: "Ready",
  currentRunId: "run-3",
});

const initial = projectTaskSnapshot(base, {
  runId: null,
  originRunId: "run-1",
  originMessageId: "message-1",
});
assert.equal(initial[0].type, "task.linked");
assert.equal(initial[0].runId, "run-1");
assert.equal(initial[0].data.originRunId, "run-1");
assert.equal(initial[0].data.originMessageId, "message-1");
assert.throws(() => projectTaskSnapshot(base, { runId: null }), /origin/);
assert.deepEqual(
  projectTaskSnapshot(
    { ...base, revision: 0 },
    { runId: "run-3", linked: true },
  ),
  [],
);
assert.deepEqual(
  projectTaskSnapshot(
    { ...base, taskId: "" },
    { runId: "run-3", linked: true },
  ),
  [],
);
