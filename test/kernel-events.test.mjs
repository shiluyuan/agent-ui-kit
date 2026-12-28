import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { AgentUI, Conversation, zhCN } from "@shiluyuan/agent-ui-kit/react";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import {
  createCheckpoint, replayEvents, restoreCheckpoint, runDiagnosticMessage,
} from "@shiluyuan/agent-ui-kit/core";

const fact = (type, data) => ({
  eventVersion: 1, executionId: "e", epoch: "one", sessionId: "s",
  runtimeSequence: "1", scope: "run", runId: "r", type, data,
});
const replay = (...facts) => replayEvents("s", facts.flatMap(projectKernelEvent).map((draft, i) => ({
  ...draft, id: "event-" + i, sequence: i + 1, sessionId: "s", version: 1,
  createdAt: "2026-01-11T00:00:00Z",
})));
const closed = (outcome, extra) => fact("run.closed", { outcome, cleanup: "confirmed", ...extra });

test("Kernel injection receipts are scoped and contain no prompt or arbitrary states", () => {
  for (const state of ["accepted", "rejected", "unconfirmed", "deferred", "applied"]) {
    const data = { clientRequestId: "inject-1", state };
    assert.deepEqual(projectKernelEvent(fact("prompt.injection", data)),
      [{ runId: "r", type: "prompt.injection", data }]);
  }
  for (const invalid of [{ state: "invented" }, { state: "accepted", text: "private" }, { state: "expired" }])
    assert.throws(() => projectKernelEvent(fact("prompt.injection", {
      clientRequestId: "inject-1", ...invalid,
    })), /Invalid agent-ui.events/);
});

test("injection and steer use distinct receipt identities across checkpoint restoration", () => {
  const request = { clientRequestId: "same" };
  const receipt = state => fact("prompt.injection", { ...request, state });
  const state = replay(receipt("deferred"), fact("input.receipt", {
    ...request, state: "accepted", nativeTurnId: "n",
  }), receipt("accepted"), receipt("applied"), receipt("deferred"), closed("succeeded"));
  assert.deepEqual([...state.entries.values()].map(e => [e.kind, e.value.state]),
    [["prompt", "applied"], ["input", "accepted"]]);
  assert.deepEqual(restoreCheckpoint("s", createCheckpoint(state)).entries, state.entries);
  assert.throws(() => replay(receipt("accepted"), receipt("rejected")), /Conflicting/);
  const html = render(h(AgentUI, { labels: zhCN, preset: "detailed" }, h(Conversation, { state })));
  assert.match(html, /提示补充 · 已加入当前提示/);
  assert.match(html, /追加输入 · 引擎已接收/);
});

test("DSH and Claude explicit limit warnings retain the partial answer without closing early", () => {
  const partial = fact("message.completed", { messageId: "a", role: "assistant", text: "partial answer" });
  for (const limit of ["length", "context", "budget", "turns"]) {
    const code = "answer.incomplete." + limit;
    const warning = fact("diagnostic", { code, severity: "warning", message: "private diagnostic" });
    assert.equal(replay(partial, warning).runs.get("r").status, "running");
    const state = replay(partial, warning, fact("run.native_ended", { outcome: "interrupted" }),
      closed("interrupted", { reason: "private reason" }));
    const restored = restoreCheckpoint("s", createCheckpoint(state));
    assert.equal(restored.runs.get("r").status, "interrupted");
    assert.equal(restored.runs.get("r").code, code);
    const html = render(h(AgentUI, { labels: zhCN }, h(Conversation, { state: restored })));
    assert.ok(html.includes(runDiagnosticMessage(code)));
    assert.match(html, /partial answer/);
    assert.doesNotMatch(JSON.stringify(createCheckpoint(state)), /private/);
  }
  for (const [severity, code] of [
    ["info", "answer.incomplete.length"], ["warning", "answer.incomplete.private"],
    ["error", "claude.raw_vendor"], ["error", "runtime.admission.timeout"],
  ]) assert.deepEqual(projectKernelEvent(fact("diagnostic", { code, severity, message: "private" })), []);
  assert.equal(runDiagnosticMessage("constructor"), undefined);
});

test("admission failure comes from the structured reason only and does not echo worker errors", () => {
  for (const reason of ["timeout", "overflow", "draining"]) {
    const admission = { reason, waitMs: 456 };
    const [row] = projectKernelEvent(closed("failed", { reason: "private", admission }));
    const code = "runtime.admission." + reason;
    assert.deepEqual(row, { runId: "r", type: "run.status", data: { status: "failed", code } });
    assert.ok(runDiagnosticMessage(code, "en"));
  }
  for (const admission of [{ reason: "secret", waitMs: 123 }, { reason: "timeout", waitMs: -1 }, null]) {
    const [row] = projectKernelEvent(closed("failed", { reason: "overflow", admission }));
    assert.deepEqual(row.data, { status: "failed" });
  }
});

test("an invalid closure cannot create a running status or leak an unscoped diagnostic", () => {
  assert.throws(() => projectKernelEvent(closed("running")), /cleanup\/result/);
  assert.throws(() => projectKernelEvent({ ...closed("failed"), scope: "session" }), /envelope/);
  assert.deepEqual(projectKernelEvent({
    ...fact("diagnostic", { severity: "error", code: "claude.authentication_failed", message: "private" }),
    scope: "session", runId: null,
  }), []);
});
