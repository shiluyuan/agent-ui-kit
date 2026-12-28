import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { PromptInjection as ReactInjection } from "@shiluyuan/agent-ui-kit/react";
import { PromptInjection as VueInjection } from "@shiluyuan/agent-ui-kit/vue";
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

test("deferred receipt is distinct from model application", async () => {
  const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", inject: () => ({ status: "deferred" }) });
  assert.equal(controller.submit("补充一个约束"), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(controller.getSnapshot().status, "deferred");
  controller.dispose();
});

test("ambiguous live injection is recovered with the same request ID", async () => {
  let request;
  const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", receiptTimeoutMs: 5, inject: (value) => { request = value; return new Promise(() => {}); } });
  assert.equal(controller.submit("保持当前任务目标"), true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(controller.getSnapshot().status, "unconfirmed");
  assert.ok(controller.settle({ clientRequestId: request.clientRequestId }, "accepted"));
  assert.equal(controller.getSnapshot().status, "accepted");
  controller.dispose();
});

const injectionEvent = (request, state) => ({
  version: 1, id: "receipt", createdAt: "2026-01-11T00:00:00Z", sequence: 1,
  sessionId: request.sessionId, runId: request.runId, type: "prompt.injection",
  data: { clientRequestId: request.clientRequestId, state },
});

test("deferred RPC admission waits for the scoped Kernel event and ignores late replays", async (t) => {
  const calls = [];
  const controller = createPromptInjection({
    sessionId: "s", runId: "r", expectedTurnId: "t",
    inject: (request) => { calls.push(request); return { state: "deferred" }; },
  });
  t.after(() => controller.dispose());
  assert.equal(controller.submit("first"), true);
  await Promise.resolve();
  const first = calls[0];
  assert.equal(controller.getSnapshot().status, "deferred");
  assert.equal(controller.getSnapshot().pending, first);
  assert.equal(controller.submit("duplicate"), false);
  const event = injectionEvent(first, "accepted");
  assert.equal(controller.settleEvent({ ...event, sessionId: "other" }), false);
  assert.equal(controller.settleEvent({ ...event, runId: "other" }), false);
  assert.equal(controller.settleEvent(injectionEvent({ ...first, clientRequestId: "other" }, "accepted")), false);
  assert.equal(controller.settleEvent(event), true);
  assert.equal(controller.getSnapshot().status, "accepted");
  assert.equal(controller.getSnapshot().pending, undefined);
  assert.equal(controller.submit("second"), true);
  await Promise.resolve();
  assert.equal(controller.settleEvent(event), false);
  assert.notEqual(calls[1].clientRequestId, first.clientRequestId);
  assert.equal(controller.settleEvent(injectionEvent(calls[1], "rejected")), true);
  assert.equal(controller.getSnapshot().status, "rejected");
  assert.equal(controller.settleEvent(injectionEvent(calls[1], "accepted")), false);
});

test("an early final event wins over the late deferred RPC, including after timeout", async (t) => {
  let resolve;
  const controller = createPromptInjection({
    sessionId: "s", runId: "r", expectedTurnId: "t",
    inject: () => new Promise(done => { resolve = done; }), receiptTimeoutMs: 5,
  });
  t.after(() => controller.dispose());
  controller.submit("one");
  const pending = controller.getSnapshot().pending;
  assert.equal(controller.settle(pending, "deferred"), true);
  await new Promise(done => setTimeout(done, 20));
  assert.equal(controller.getSnapshot().status, "unconfirmed");
  assert.equal(controller.getSnapshot().pending, pending);
  assert.equal(controller.settle(pending, "accepted"), true);
  resolve({ status: "deferred" });
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, "accepted");
});

test("React and Vue disable repeated delivery while pending and show the final rejection", async (t) => {
  const controller = createPromptInjection({
    sessionId: "s", runId: "r", expectedTurnId: "t", inject: () => ({ status: "deferred" }),
  });
  t.after(() => controller.dispose());
  const render = async () => [
    renderToStaticMarkup(createElement(ReactInjection, { controller })),
    await renderToString(createSSRApp({ render: () => h(VueInjection, { controller }) })),
  ];
  controller.submit("one");
  await Promise.resolve();
  for (const html of await render()) {
    assert.match(html, /data-status="deferred"/);
    assert.match(html, /<textarea[^>]*disabled/);
  }
  controller.settle(controller.getSnapshot().pending, "rejected", "Turn already closed");
  for (const html of await render()) {
    assert.match(html, /data-status="rejected"/);
    assert.match(html, /Turn already closed/);
    assert.doesNotMatch(html, /<textarea[^>]*disabled/);
  }
});

test("workspace provisional and expired receipts do not assert prompt application", async (t) => {
  for (const state of ["accepted", "submitted"]) {
    const controller = createPromptInjection({
      sessionId: "s", runId: "r", expectedTurnId: "t",
      inject: () => ({ state, delivery: "deferred" }),
    });
    t.after(() => controller.dispose());
    controller.submit("one");
    await Promise.resolve();
    assert.equal(controller.getSnapshot().status, "deferred");
    assert.equal(controller.submit("duplicate"), false);
    assert.equal(controller.settle(controller.getSnapshot().pending, "expired"), true);
    for (const html of [
      renderToStaticMarkup(createElement(ReactInjection, { controller })),
      await renderToString(createSSRApp({ render: () => h(VueInjection, { controller }) })),
    ]) {
      assert.match(html, /data-status="expired"/);
      assert.match(html, /Delivery expired/);
      assert.doesNotMatch(html, /<textarea[^>]*disabled/);
    }
  }
});

test("a transport error stays reconcilable and a committed unknown receipt releases its pending ID", async (t) => {
  for (const inject of [
    () => Promise.reject(new Error("private provider URL")),
    () => ({ state: "accepted", runId: "other" }),
  ]) {
    const controller = createPromptInjection({ sessionId: "s", runId: "r", expectedTurnId: "t", inject });
    t.after(() => controller.dispose());
    controller.submit("one");
    const request = controller.getSnapshot().pending;
    await Promise.resolve();
    assert.equal(controller.getSnapshot().status, "unconfirmed");
    assert.equal(controller.getSnapshot().pending, request);
    assert.doesNotMatch(JSON.stringify(controller.getSnapshot()), /private/);
    assert.equal(controller.settle(request, "deferred"), false);
    assert.equal(controller.settleEvent(injectionEvent(request, "unconfirmed")), true);
    assert.equal(controller.getSnapshot().pending, undefined);
    assert.equal(controller.settleEvent(injectionEvent(request, "accepted")), false);
  }
});

test("applied wins over late admission and closure seals a pending request without retry", async (t) => {
  const controller = createPromptInjection({
    sessionId: "s", runId: "r", expectedTurnId: "t", inject: () => ({ state: "deferred" }),
  });
  t.after(() => controller.dispose());
  controller.submit("one");
  const first = controller.getSnapshot().pending;
  assert.ok(controller.settleEvent(injectionEvent(first, "applied")));
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, "applied");
  assert.ok(controller.submit("two"));
  const end = { ...injectionEvent(first), type: "run.status", data: { status: "interrupted" } };
  assert.equal(controller.settleEvent({ ...end, runId: "other" }), false);
  assert.ok(controller.settleEvent(end));
  await Promise.resolve();
  assert.equal(controller.getSnapshot().status, "unconfirmed");
  assert.equal(controller.getSnapshot().pending, undefined);
  assert.equal(controller.submit("duplicate"), false);
});
