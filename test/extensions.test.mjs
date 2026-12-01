import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { ExtensionList as ReactList } from "@shiluyuan/agent-ui-kit/react";
import { ExtensionList as VueList } from "@shiluyuan/agent-ui-kit/vue";
import { extensionControls } from "@shiluyuan/agent-ui-kit/core";
const item = {
  id: "review",
  kind: "skill",
  description: "Review a change",
  enabled: false,
  available: false,
  reason: "disabled",
  requiredTools: [],
  tools: [],
};
test("both renderers expose independent availability and per-run selection controls", async () => {
  const calls = [];
  const p = {
    catalog: { revision: 7, items: [item] },
    onSetEnabled: (...a) => calls.push(a),
    onSelect: (...a) => calls.push(a),
    onRegister: (...a) => calls.push(a),
    formatReason: () => "Paused",
  };
  for (const html of [
    renderToStaticMarkup(React.createElement(ReactList, p)),
    await renderToString(createSSRApp(() => h(VueList, p))),
  ]) {
    assert.match(html, /Paused/);
    assert.match(html, /Register MCP server/);
    assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
    assert.equal((html.match(/ disabled(?:=""| |>)/g) ?? []).length, 1);
  }
  const c = extensionControls(p);
  c.register[1].run();
  c.items[0].switches[0].change(true);
  assert.equal(c.items[0].switches[1].disabled, true);
  const ready = extensionControls({
    ...p,
    catalog: {
      revision: 8,
      items: [{ ...item, enabled: true, available: true, reason: undefined }],
    },
  });
  ready.items[0].switches[1].change(true);
  assert.deepEqual(calls, [["mcp"], ["review", true, 7], ["review", true]]);
  assert.ok(
    extensionControls({ ...p, busy: true }).items[0].switches.every(
      (x) => x.disabled,
    ),
  );
});
