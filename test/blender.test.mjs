import assert from "node:assert/strict";
import test from "node:test";
import { projectBlenderEvent } from "../dist/adapters/blender.js";
import { applyEvents, replayEvents } from "../dist/core/index.js";
import { id, seal, view } from "./support/scenario.mjs";

const scope = { projectId: "p", sessionId: id, runId: "r" };
const source = (type, payload, seq = 1) => ({
  schemaVersion: 1, ...scope, seq, type, payload,
});
function play(...facts) {
  const drafts = facts.flatMap(([type, payload], i) =>
    projectBlenderEvent(source(type, payload, i + 1), scope));
  assert.doesNotMatch(JSON.stringify(drafts), /private|base64|\.\/|Bearer/);
  const frames = seal(drafts.map(d => [d.type, d.data, d.runId]));
  const state = replayEvents(id, frames);
  assert.equal(applyEvents(state, frames), state);
  return { state, entries: [...state.entries.values()] };
}

test("Blender accepts only scoped, versioned, persisted source events and files", () => {
  const capture = { ...scope, id: "photo", mime: "image/jpeg", phase: "after" };
  const event = source("capture.created", { capture });
  for (const bad of [
    { projectId: undefined }, { projectId: "other" }, { sessionId: undefined },
    { sessionId: "s" }, { runId: "other" }, { seq: 0 }, { seq: 1.2 },
    { schemaVersion: 2 }, { seq: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.deepEqual(projectBlenderEvent({ ...event, ...bad }, scope), []);
  for (const bad of [
    { id: "../private" }, { projectId: "other" }, { projectId: undefined },
    { sessionId: "s" }, { runId: "other" }, { mime: "image/svg+xml" },
  ]) assert.deepEqual(projectBlenderEvent(source("capture.created", {
    capture: { ...capture, ...bad },
  }), scope), []);
  assert.deepEqual(projectBlenderEvent(source("artifact.created", {
    artifact: { projectId: "other", id: "x", name: "scene.glb" },
  }), scope), []);
});

test("Blender retains confirmed scene changes and pictures after a tool failure", () => {
  const action = { callId: "c", name: "execute_blender_code" };
  const file = { projectId: "p", path: "./private", data: "base64" };
  const { state, entries } = play(
    ["run.status", { status: "running" }],
    ["work.phase", { phase: "modeling" }],
    ["runtime.item.started", { itemType: "mcpToolCall", item: { server: "blender" } }],
    ["tool.started", { ...action, args: { code: "private" } }],
    ["scene.receipt", { callId: "c", receipt: {
      created: ["private"], modified: [{ name: "private" }], deleted: [],
    } }],
    ["capture.created", { capture: { ...file, runId: "r", id: "a", mime: "image/jpeg", phase: "inspection:front" } }],
    ["tool.failed", { ...action, error: "Bearer private" }],
    ["runtime.item.completed", { itemType: "reasoning", item: { content: ["private"] } }],
    ["snapshot.created", { snapshot: { ...file, id: "b", name: "private" } }],
    ["artifact.created", { artifact: { ...file, id: "b", name: "scene.glb" } }],
    ["work.summary", { saved: true, savedFile: "./private", verification: "failed" }],
    ["run.status", { status: "interrupted", error: "private" }],
  );
  const tools = entries.filter(e => e.kind === "tool");
  assert.equal(tools.length, 1);
  assert.equal(tools[0].status, "failed");
  assert.equal(tools[0].progress.message, "新增 1 · 修改 1 · 移除 0");
  assert.deepEqual(entries.filter(e => e.kind === "artifact").map(e =>
    [e.value.artifactId, e.value.mediaType, e.value.version]), [
    ["capture:a", "image/jpeg", 1],
    ["snapshot:b", "application/x-blender", 1],
    ["artifact:b", "model/gltf-binary", 1],
  ]);
  assert.equal(state.runs.get("r").status, "interrupted");
  assert.match(view(state), /检查画面 · 正面/);
  assert.match(view(state), /场景已保存 · 仍需检查/);
});

test("Blender merges work-plan updates and streamed text without double counting", () => {
  const steps = [{ id: "mesh", step: "建立网格", status: "in_progress", objectNames: ["private"] }];
  const done = [{ ...steps[0], status: "completed", note: "private" }];
  const { state, entries } = play(
    ["run.status", { status: "queued" }],
    ["run.status", { status: "running" }],
    ["work.plan", { plan: { steps } }],
    ["plan.updated", { itemId: "work-plan", steps }],
    ["work.plan", { plan: { steps: done } }],
    ["plan.updated", { itemId: "work-plan", steps: done }],
    ["quality.inspection", { inspection: {
      projectId: "p", issues: ["private"], summary: { errorCount: 0, warningCount: 2 },
    } }],
    ["verification", { passed: true, observations: "private" }],
    ["message.started", { itemId: "m", phase: "final_answer", text: "" }],
    ["message.delta", { itemId: "m", delta: "已建立" }],
    ["message.completed", { itemId: "m", text: "已完成网格。" }],
    ["message.completed", { itemId: "n", text: "private", phase: "analysis" }],
    ["run.status", { status: "succeeded" }],
  );
  const plans = entries.filter(e => e.kind === "activity" && e.value.kind === "plan");
  assert.equal(plans.length, 1);
  assert.equal(plans[0].value.status, "succeeded");
  assert.equal(plans[0].value.completed, 1);
  assert.equal(plans[0].value.revision, 6);
  const messages = entries.filter(e => e.kind === "message");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "已完成网格。");
  assert.equal(messages[0].phase, "final_answer");
  assert.match(view(state), /结构检查 · 0 项错误 · 2 项提醒/);
});

test("Blender cancellation stays pending until the runner confirms the outcome", () => {
  const facts = [
    ["run.status", { status: "running" }],
    ["plan.updated", { turnId: "t", steps: [{ step: "生成预览", status: "inProgress" }] }],
    ["tool.started", { callId: "c", name: "capture_views" }],
    ["run.status", { status: "cancelling" }],
  ];
  const pending = play(...facts);
  assert.equal(pending.state.runs.get("r").status, "running");
  assert.match(view(pending.state), /正在停止 Blender 操作/);
  const { state, entries } = play(...facts, ["run.status", { status: "cancelled" }]);
  assert.equal(state.runs.get("r").status, "cancelled");
  assert.equal(entries.find(e => e.kind === "tool").status, "unknown");
  assert.equal(entries.find(e => e.id === "plan:t").value.status, "cancelled");
  assert.equal(entries.find(e => e.id === "phase").value.status, "cancelled");
});
