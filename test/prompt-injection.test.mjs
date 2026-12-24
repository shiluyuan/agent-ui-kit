import test from "node:test";
import assert from "node:assert/strict";
import { createPromptInjection } from "@shiluyuan/agent-ui-kit/core";

test("prompt injection targets the live run and does not become a queued item", async () => {
  const calls = [];
  const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", inject: (request) => { calls.push(request); } });
  assert.equal(controller.submit("请优先检查错误"), true);
  assert.equal(controller.submit("第二条"), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].runId, "r");
  assert.equal(calls[0].expectedTurnId, "t");
  assert.equal(calls[0].text, "请优先检查错误");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(controller.getSnapshot().status, "accepted");
  assert.equal(controller.getSnapshot().pending, undefined);
  controller.dispose();
});

test("deferred receipt is distinct from model application", async () => {\n  const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", inject: () => ({ status: "deferred" }) });\n  assert.equal(controller.submit("补充一个约束"), true);\n  await new Promise((resolve) => setTimeout(resolve, 0));\n  assert.equal(controller.getSnapshot().status, "deferred");\n  controller.dispose();\n});\n\ntest("ambiguous live injection is recovered with the same request ID", async () => {
  let request;
  const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", receiptTimeoutMs: 5, inject: (value) => { request = value; return new Promise(() => {}); } });
  assert.equal(controller.submit("保持当前任务目标"), true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(controller.getSnapshot().status, "unconfirmed");
  assert.ok(controller.settle({ clientRequestId: request.clientRequestId }, "accepted"));
  assert.equal(controller.getSnapshot().status, "accepted");
  controller.dispose();
});
