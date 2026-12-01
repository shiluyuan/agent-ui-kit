import assert from "node:assert/strict";
import test from "node:test";
import { createElement as element } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { appearancePresets, resolveAppearance } from "@shiluyuan/agent-ui-kit/core";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";

const entry = { kind: "message", key: "m", id: "m", runId: null, createdAt: "now",
  status: "complete", role: "user", text: "<input>", parts: [
    { kind: "citation", label: "Handbook", resourceId: "doc-1" },
  ] };

test("appearance inherits individual fields and preserves the legacy default", () => {
  assert.deepEqual(resolveAppearance(), { layout: "single", messages: "default", composer: "inline", surface: "flat" });
  assert.deepEqual(resolveAppearance({ messages: undefined, layout: "sidebar" }, appearancePresets.workbench),
    { ...appearancePresets.workbench, layout: "sidebar" });
});

test("React and Vue SSR expose the same nested appearance, named regions and safe message text", async () => {
  const outer = { appearance: appearancePresets.workbench, tokens: { sidebarWidth: 216 } };
  const inner = { appearance: { messages: "bubble" } };
  const react = renderToStaticMarkup(element(R.AgentUI, outer, element(R.AgentUI, inner,
    element(R.AgentShell, { empty: true, sidebar: "Sessions list", welcome: "Welcome",
      toolbar: "Tools", composer: "Compose" },
      element(R.Message, { entry, avatar: "Avatar", actions: "Copy" })))));
  const vue = await renderToString(createSSRApp({ render: () => h(V.AgentUI, outer, () =>
    h(V.AgentUI, inner, () => h(V.AgentShell, { empty: true }, {
      default: () => h(V.Message, { entry }, { avatar: () => "Avatar", actions: () => "Copy" }),
      sidebar: () => "Sessions list", welcome: () => "Welcome", toolbar: () => "Tools", composer: () => "Compose",
    }))) }));
  for (const html of [react, vue]) {
    for (const value of ['--auk-sidebar-width:216px', 'data-layout="workspace"', 'data-surface="glass"',
      'data-composer="bottom"', 'data-variant="bubble"', 'Welcome', 'Sessions list', 'Avatar', 'Copy',
      'Handbook', 'Tools', 'Compose']) assert.ok(html.includes(value), value);
    assert.doesNotMatch(html, /<input\b|class="auk-panel auk-inspector"/);
  }
});
