import assert from "node:assert/strict";
import test from "node:test";
import { projectKernelEvent } from "../dist/adapters/kernel.js";

test("Kernel prompt.injection receipts are projected as public UI events", () => {
  const data = { clientRequestId: "inject-1", state: "accepted" };
  const [event] = projectKernelEvent({
    eventVersion: 1,
    executionId: "execution-1",
    epoch: "epoch-1",
    runtimeSequence: "1",
    sessionId: "session-1",
    scope: "run",
    runId: "run-1",
    type: "prompt.injection",
    data,
  });
  assert.deepEqual(event, { runId: "run-1", type: "prompt.injection", data });
});

test("Kernel prompt.injection rejects non-terminal delivery states", () => {
  assert.throws(() => projectKernelEvent({
    eventVersion: 1,
    executionId: "execution-1",
    epoch: "epoch-1",
    runtimeSequence: "1",
    sessionId: "session-1",
    scope: "run",
    runId: "run-1",
    type: "prompt.injection",
    data: { clientRequestId: "inject-1", state: "deferred" },
  }), /Invalid agent-ui.events\/1 frame/);
});
