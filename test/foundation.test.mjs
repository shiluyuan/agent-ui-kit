import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h as vh } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  createSharedState,
  sharedStateEventFromRuntime,
  officialAgentUIProfiles,
  profileShowsEvent,
  projectRuntimeEvent,
  materializeRuntimeUiEvents,
  resolveAgentUIProfile,
  resolvePresentationState,
  replayEvents,
} from "@shiluyuan/agent-ui-kit/core";
import { createAdapterRegistry } from "@shiluyuan/agent-ui-kit/adapters/registry";
import { createOpenUiStreamParser } from "@shiluyuan/agent-ui-kit/adapters/surfaces/openui";
import { createA2UiSurfaceRuntime } from "@shiluyuan/agent-ui-kit/adapters/surfaces/a2ui";
import { createKernelRuntimeAdapter } from "@shiluyuan/agent-ui-kit/adapters/runtime/kernel";
import * as react from "@shiluyuan/agent-ui-kit/react";
import * as vue from "@shiluyuan/agent-ui-kit/vue";
import {
  basicSurfaceCatalog,
  createSurfaceRuntime,
  surfaceEventFromRuntime,
  SurfaceRuntimeError,
} from "@shiluyuan/agent-ui-kit/surfaces";

const envelope = (type, data, sequence = 1) => ({
  version: 1,
  id: `runtime-${sequence}`,
  sequence,
  runtimeSequence: String(sequence),
  executionId: "exec-1",
  epoch: "epoch-1",
  sessionId: "session-1",
  runId: "run-1",
  createdAt: new Date(1700000000000 + sequence).toISOString(),
  type,
  data,
});

test("runtime-to-ui projects run facts and keeps state/surface lanes separate", () => {
  const waiting = projectRuntimeEvent(envelope("run.waiting", {
    status: "waiting_input",
    reason: "需要补充信息",
  }));
  assert.equal(waiting.kind, "ui-events");
  assert.deepEqual(waiting.events[0], {
    runId: "run-1",
    type: "run.status",
    data: { status: "waiting_input", error: "需要补充信息" },
  });
  assert.equal(projectRuntimeEvent(envelope("state.snapshot", {
    stateId: "shared",
    revision: 1,
    value: { count: 0 },
  })).kind, "state");
  assert.equal(projectRuntimeEvent(envelope("surface.closed", {
    surfaceId: "surface-1",
    catalogId: "basic",
    reason: "done",
  })).kind, "surface");
  const declaration = projectRuntimeEvent(envelope("run.declaration", {
    harnessId: "codex",
    providerId: "openai",
    modelId: "gpt",
    capabilities: ["tools", "state"],
    supportedSurfaces: ["basic"],
  }));
  assert.deepEqual(declaration.events[0].data.enabled, ["tools", "state"]);
  assert.equal(declaration.events[0].data.modelId, "gpt");
  const materialized = materializeRuntimeUiEvents(envelope("run.waiting", {
    status: "waiting_input",
    reason: "需要补充信息",
  }));
  assert.equal(materialized[0].id, "runtime-1");
  assert.equal(materialized[0].sequence, 1);
  assert.equal(materialized[0].type, "run.status");
  const replayed = replayEvents("session-1", materialized);
  assert.equal(replayed.runs.get("run-1").status, "waiting_input");
});

test("message content parts keep media, code and table references typed", () => {
  const state = replayEvents("session-1", [{
    version: 1,
    id: "message-1",
    sequence: 1,
    sessionId: "session-1",
    runId: "run-1",
    createdAt: new Date().toISOString(),
    type: "message.completed",
    data: {
      messageId: "message-1",
      role: "assistant",
      text: "结果",
      parts: [
        { kind: "image", resourceId: "img-1", label: "图像", mediaType: "image/png" },
        { kind: "code", text: "select 1", language: "sql" },
        { kind: "table", resourceId: "table-1", label: "数据表", mediaType: "text/csv" },
      ],
    },
  }]);
  assert.equal(state.entries.get(JSON.stringify(["message", "run-1", "message-1"])).parts.length, 3);
});

test("rich ContentPart rendering stays safe and host-extensible", async () => {
  const state = replayEvents("session-1", [{
    version: 1, id: "rich-message", sequence: 1, sessionId: "session-1", runId: "run-1",
    createdAt: new Date().toISOString(), type: "message.completed", data: {
      messageId: "rich-message", role: "assistant", text: "正文", parts: [
        { kind: "image", resourceId: "img-1", label: "图像", alt: "示意图" },
        { kind: "code", text: "select 1", language: "sql" },
      ],
    },
  }]);
  const entry = state.entries.get(JSON.stringify(["message", "run-1", "rich-message"]));
  const reactHtml = renderToStaticMarkup(h(react.Message, { entry }));
  const vueHtml = await renderToString(createSSRApp(() => vh(vue.Message, { entry })));
  assert.match(reactHtml, /data-kind="image"/);
  assert.match(reactHtml, /data-language="sql"/);
  assert.match(vueHtml, /示意图/);
});

test("shared state applies atomic patches and rejects stale bases", () => {
  const state = createSharedState("shared", { count: 0 });
  assert.deepEqual(state.apply({
    type: "state.delta",
    stateId: "shared",
    baseRevision: 1,
    revision: 2,
    patch: [{ op: "replace", path: "/count", value: 1 }],
  }), { stateId: "shared", revision: 2, value: { count: 1 } });
  assert.throws(() => state.apply({
    type: "state.delta",
    stateId: "shared",
    baseRevision: 1,
    revision: 3,
    patch: [{ op: "replace", path: "/count", value: 2 }],
  }), /base revision/);
});

test("runtime state and surface projections can feed their independent stores", () => {
  const stateEvent = projectRuntimeEvent(envelope("state.snapshot", {
    stateId: "shared",
    revision: 1,
    value: { ready: true },
  }));
  assert.equal(stateEvent.kind, "state");
  assert.equal(sharedStateEventFromRuntime(stateEvent.event).type, "state.snapshot");
  const surfaceEvent = projectRuntimeEvent(envelope("surface.opened", {
    surfaceId: "surface-1",
    catalogId: "basic",
    revision: 1,
    tree: { id: "root", component: "Text" },
  }));
  assert.equal(surfaceEvent.kind, "surface");
  assert.equal(surfaceEventFromRuntime(surfaceEvent.event).type, "surface.opened");
});

test("surface runtime validates catalog, revisions and patch scope", () => {
  const surface = createSurfaceRuntime({ catalog: basicSurfaceCatalog });
  const base = {
    version: 1,
    id: "surface-event-1",
    sequence: 1,
    sessionId: "session-1",
    runId: "run-1",
    surfaceId: "surface-1",
    catalogId: "basic",
    revision: 1,
    createdAt: new Date().toISOString(),
  };
  surface.apply({
    ...base,
    type: "surface.opened",
    data: {
      tree: {
        id: "root",
        component: "Column",
        children: [{ id: "title", component: "Text", props: { text: "开始" } }],
      },
      data: { count: 0 },
    },
  });
  const next = surface.apply({
    ...base,
    id: "surface-event-2",
    sequence: 2,
    revision: 2,
    type: "surface.patch",
    data: {
      baseRevision: 1,
      target: "tree",
      patch: [{ op: "replace", path: "/children/0/props/text", value: "完成" }],
    },
  });
  assert.equal(next.revision, 2);
  assert.equal(next.tree.children[0].props.text, "完成");
  assert.throws(() => surface.apply({
    ...base,
    id: "surface-event-3",
    sequence: 3,
    revision: 3,
    type: "surface.patch",
    data: { baseRevision: 1, target: "tree", patch: [] },
  }), (error) => error instanceof SurfaceRuntimeError && error.code === "revision_conflict");
  assert.deepEqual(surface.apply({
    ...base,
    id: "surface-event-2",
    sequence: 2,
    revision: 2,
    type: "surface.patch",
    data: {
      baseRevision: 1,
      target: "tree",
      patch: [{ op: "replace", path: "/children/0/props/text", value: "完成" }],
    },
  }), next);
});

test("OpenUI stream parser validates envelopes across chunk boundaries", () => {
  const frames = [];
  const parser = createOpenUiStreamParser((frame) => frames.push(frame));
  const frame = JSON.stringify({
    version: 1,
    id: "open-1",
    sequence: 1,
    sessionId: "session-1",
    runId: "run-1",
    surfaceId: "surface-1",
    catalogId: "basic",
    revision: 1,
    createdAt: new Date().toISOString(),
    type: "surface.opened",
    data: { tree: { id: "root", component: "Text" } },
  });
  parser.push(frame.slice(0, 20));
  parser.push(frame.slice(20) + "\n");
  parser.end();
  assert.equal(frames.length, 1);
  assert.throws(() => createOpenUiStreamParser(() => {}).push("{}\n"));
});

test("A2UI Basic operations project to the isolated Surface Runtime", () => {
  const surface = createA2UiSurfaceRuntime({
    surfaceId: "a2ui-1",
    sessionId: "session-1",
    runId: "run-1",
    now: () => new Date(1700000000000).toISOString(),
  });
  assert.equal(surface.apply({
    version: "1.0",
    createSurface: {
      surfaceId: "a2ui-1",
      catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    },
  }).status, "open");
  const updated = surface.apply({
    version: "1.0",
    updateComponents: {
      surfaceId: "a2ui-1",
      components: [
        { id: "root", component: "Column", children: ["title"] },
        { id: "title", component: "Text", text: "你好" },
      ],
    },
  });
  assert.equal(updated.tree.children[0].props.text, "你好");
  assert.deepEqual(surface.apply({
    version: "1.0",
    updateDataModel: { surfaceId: "a2ui-1", path: "/answer", value: "ok" },
  }).data, { answer: "ok" });
  assert.equal(surface.submitAction("submit", { answer: "ok" }).lastAction.name, "submit");
});

test("profiles merge display policy without copying components", () => {
  const profile = resolveAgentUIProfile(officialAgentUIProfiles.fleet, {
    ui: { density: "comfortable" },
    presentation: { tool: { afterCompleted: "expanded" } },
  });
  assert.equal(profile.product, "fleet");
  assert.equal(profile.ui.density, "comfortable");
  assert.equal(profile.presentation.tool.afterCompleted, "expanded");
  assert.equal(profileShowsEvent(profile, "tool.completed"), true);
  assert.equal(resolvePresentationState(profile, {
    family: "tool",
    status: "completed",
    manual: "collapsed",
  }).source, "manual");
});

test("React and Vue consume the same profile defaults", async () => {
  const profile = officialAgentUIProfiles.workspace;
  const reactHtml = renderToStaticMarkup(h(react.AgentUI, { profile }, h("span", null, "内容")));
  const vueHtml = await renderToString(createSSRApp(() =>
    vh(vue.AgentUI, { profile }, { default: () => vh("span", null, "内容") }),
  ));
  assert.match(reactHtml, /data-density="compact"/);
  assert.match(vueHtml, /data-density="compact"/);
  assert.match(reactHtml, /data-typography/);
  assert.match(vueHtml, /auk/);
});

test("Vue Conversation renders the same core timeline families", async () => {
  const state = replayEvents("session-1", [
    {
      version: 1, id: "run-1", sequence: 1, sessionId: "session-1", runId: "run-1",
      createdAt: new Date().toISOString(), type: "run.started", data: { label: "助手" },
    },
    {
      version: 1, id: "message-1", sequence: 2, sessionId: "session-1", runId: "run-1",
      createdAt: new Date().toISOString(), type: "message.completed", data: {
        messageId: "message-1", role: "assistant", text: "已完成 **结果**",
      },
    },
    {
      version: 1, id: "tool-1", sequence: 3, sessionId: "session-1", runId: "run-1",
      createdAt: new Date().toISOString(), type: "tool.started", data: {
        callId: "tool-1", name: "search", input: { q: "ui kit" },
      },
    },
  ]);
  const html = await renderToString(createSSRApp(() =>
    vh(vue.AgentUI, null, {
      default: () => vh(vue.Conversation, { state, pageSize: 20 }),
    }),
  ));
  assert.match(html, /已完成/);
  assert.match(html, /search/);
});

test("Vue ActivityStream is available beside the React binding", async () => {
  const html = await renderToString(createSSRApp(() => vh(vue.ActivityStream, {
    items: [{ id: "activity-1", kind: "command", status: "succeeded", title: "检查项目", output: "ok" }],
    locale: "zh",
  })));
  assert.match(html, /auk-activity-stream/);
  assert.match(html, /检查项目/);
});

test("React and Vue SurfaceRenderer stay catalog-scoped and host-controlled", async () => {
  const state = {
    version: 1,
    surfaceId: "surface-ui",
    sessionId: "session-1",
    runId: "run-1",
    catalogId: "basic",
    revision: 1,
    status: "open",
    tree: {
      id: "root", component: "Column", children: [
        { id: "title", component: "Text", props: { text: "受控 Surface" } },
        { id: "submit", component: "Button", props: { label: "提交", action: "submit" } },
      ],
    },
    data: null,
  };
  const reactHtml = renderToStaticMarkup(h(react.SurfaceRenderer, { state }));
  const vueHtml = await renderToString(createSSRApp(() => vh(vue.SurfaceRenderer, { state })));
  assert.match(reactHtml, /受控 Surface/);
  assert.match(vueHtml, /提交/);
  assert.match(reactHtml, /data-status="open"/);
});

test("adapter registry isolates runtime and product registrations", () => {
  const registry = createAdapterRegistry();
  registry.register({ id: "kernel", kind: "runtime", version: "1.0", adapter: {} });
  registry.register({ id: "ark", kind: "product", version: "1.0", adapter: {} });
  assert.equal(registry.list("runtime").length, 1);
  assert.equal(registry.has("ark"), true);
  assert.throws(() => registry.register({ id: "kernel", kind: "runtime", version: "1.0", adapter: {} }));
});

test("runtime and surface boundaries reject forged payloads and restore by scope", () => {
  assert.throws(() => projectRuntimeEvent(envelope("message.completed", {
    messageId: "m1", role: "assistant", text: "ok", parts: [{ kind: "code", text: 42 }],
  })), /Invalid agent-ui/);
  const invalid = envelope("run.waiting", { status: "waiting_input" });
  delete invalid.runtimeSequence;
  assert.throws(() => projectRuntimeEvent(invalid), /runtime-to-ui/);

  const surface = createSurfaceRuntime({ catalog: basicSurfaceCatalog, sessionId: "session-1", runId: "run-1" });
  const base = {
    version: 1, id: "restore-1", sequence: 1, sessionId: "session-1", runId: "run-1",
    surfaceId: "restore-surface", catalogId: "basic", revision: 1,
    createdAt: new Date().toISOString(), type: "surface.opened",
    data: { tree: { id: "root", component: "Text", props: { text: "ok" } } },
  };
  surface.apply(base);
  const wrongCatalog = createSurfaceRuntime({ catalog: basicSurfaceCatalog });
  assert.throws(() => wrongCatalog.apply({ ...base, catalogId: "other" }), /catalog/);
  const malformed = createSurfaceRuntime({ catalog: basicSurfaceCatalog });
  assert.throws(() => malformed.apply({ ...base, data: { tree: null } }), /node|tree/);
  const copy = createSurfaceRuntime({ catalog: basicSurfaceCatalog, sessionId: "session-1", runId: "run-1" });
  copy.restore(surface.snapshot(), 1);
  assert.equal(copy.snapshot().tree.component, "Text");
  assert.throws(() => copy.apply({ ...base, id: "restore-action", sequence: 2, type: "surface.action_submitted", revision: 2, data: { actionId: "a1", name: "submit" } }), /revision/);
});

test("A2UI batches are atomic and a deleted surface can be reopened", () => {
  const surface = createA2UiSurfaceRuntime({ surfaceId: "atomic", sessionId: "session-1", runId: "run-1" });
  surface.apply({ version: "1.0", createSurface: { surfaceId: "atomic", catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json" } });
  assert.throws(() => surface.apply({ version: "1.0", updateComponents: {
    surfaceId: "atomic", components: [{ id: "root", component: "Column", children: ["missing"] }],
  } }), /Missing A2UI child/);
  assert.throws(() => surface.apply({ version: "1.0", updateDataModel: { surfaceId: "other", path: "/x", value: 1 } }), /scope/);
  const next = surface.apply({ version: "1.0", updateComponents: {
    surfaceId: "atomic", components: [
      { id: "root", component: "Column", children: ["title"] },
      { id: "title", component: "Text", text: "原子" },
    ],
  } });
  assert.equal(next.tree.children[0].props.text, "原子");
  surface.apply({ version: "1.0", deleteSurface: { surfaceId: "atomic" } });
  assert.equal(surface.snapshot(), undefined);
  assert.equal(surface.apply({ version: "1.0", createSurface: { surfaceId: "atomic", catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json" } }).status, "open");
});

test("Kernel runtime adapter detects reused event IDs with changed content", () => {
  const adapter = createKernelRuntimeAdapter();
  const event = envelope("run.status", { status: "running" });
  adapter.project(event);
  assert.throws(() => adapter.project({ ...event, data: { status: "failed" } }), /ID was reused/);
});
