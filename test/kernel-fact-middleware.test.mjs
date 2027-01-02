import assert from "node:assert/strict";
import test from "node:test";
import { createKernelFactMiddleware } from "../dist/adapters/kernel.js";

const fact = (type, data, runtimeSequence = "1", extra = {}) => ({
  eventVersion: 1,
  executionId: "execution-1",
  epoch: "epoch-1",
  sessionId: "session-1",
  runtimeSequence,
  scope: "run",
  runId: "run-1",
  type,
  data,
  ...extra,
});

const now = () => "2027-01-01T00:00:00.000Z";

test("KernelFact middleware normalizes native facts into ordered UI events", () => {
  const middleware = createKernelFactMiddleware({ now });
  const [event] = middleware.accept(fact("message.completed", {
    messageId: "message-1",
    role: "assistant",
    text: "ready",
  }));
  assert.equal(event.type, "message.completed");
  assert.equal(event.sequence, 1);
  assert.equal(event.sessionId, "session-1");
  assert.equal(event.createdAt, now());
  assert.match(event.id, /^kernel:[0-9a-f]{16}:1$/);
  assert.deepEqual(middleware.scope(), {
    executionId: "execution-1",
    epoch: "epoch-1",
    sessionId: "session-1",
    lastRuntimeSequence: "1",
    uiSequence: 1,
  });
});

test("KernelFact middleware is idempotent, bounded and fail-closed on scope or order changes", () => {
  const middleware = createKernelFactMiddleware({ now, seenLimit: 64 });
  const first = fact("message.completed", {
    messageId: "message-1",
    role: "assistant",
    text: "ready",
  }, "2");
  middleware.accept(first);
  assert.deepEqual(middleware.accept(first), []);
  assert.throws(
    () => middleware.accept({ ...first, data: { ...first.data, text: "changed" } }),
    /Conflicting Kernel fact replay/,
  );
  assert.throws(
    () => middleware.accept(fact("message.completed", {
      messageId: "message-2", role: "assistant", text: "late",
    }, "1")),
    /not increasing/,
  );
  assert.throws(
    () => middleware.accept(fact("message.completed", {
      messageId: "message-2", role: "assistant", text: "foreign",
    }, "3", { executionId: "other-execution" })),
    /scope changed/,
  );
  assert.deepEqual(middleware.metrics(), {
    acceptedFacts: 1,
    duplicateFacts: 1,
    projectedFacts: 1,
    hostOnlyFacts: 0,
    droppedFacts: 0,
    emittedEvents: 1,
    lastRuntimeSequence: "2",
    uiSequence: 1,
  });
});

test("KernelFact middleware reports host-only and private dropped facts", () => {
  const middleware = createKernelFactMiddleware({ now });
  assert.deepEqual(middleware.accept(fact("runtime.process_bound", {})), []);
  assert.deepEqual(middleware.accept(fact("diagnostic", {
    code: "provider.private",
    severity: "error",
    message: "do not publish",
  }, "2")), []);
  const [closed] = middleware.accept(fact("run.closed", {
    outcome: "succeeded",
    cleanup: "confirmed",
  }, "3"));
  assert.equal(closed.type, "run.status");
  const metrics = middleware.metrics();
  assert.equal(metrics.hostOnlyFacts, 1);
  assert.equal(metrics.droppedFacts, 1);
  assert.equal(metrics.projectedFacts, 1);
  assert.equal(metrics.emittedEvents, 1);
});
