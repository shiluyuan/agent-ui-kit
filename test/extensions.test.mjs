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

test("preflight reports missing providers and values, and never auto-enables an extension", async () => {
  const { inspectExtensionSelection } = await import(
    "@shiluyuan/agent-ui-kit/core"
  );
  const base = {
    enabled: true,
    available: true,
    tools: [],
    requiredTools: [],
    description: "test",
  };
  const catalog = {
    revision: 7,
    items: [
      { ...base, id: "format", kind: "prompt", parameters: ["lang"] },
      {
        ...base,
        id: "review",
        kind: "skill",
        requiredTools: ["lookup", "fixed"],
      },
      { ...base, id: "notes", kind: "mcp", tools: ["lookup"] },
      {
        ...base,
        id: "off",
        kind: "tool",
        enabled: false,
        available: false,
        tools: ["unavailable"],
      },
    ],
  };
  const selected = ["review", "format"];
  const partial = inspectExtensionSelection(catalog, selected);
  assert.equal(partial.request, undefined);
  assert.deepEqual(partial.issues, [
    {
      kind: "required-tool",
      id: "review",
      tool: "lookup",
      providers: ["notes"],
    },
    { kind: "required-tool", id: "review", tool: "fixed", providers: [] },
    { kind: "missing-parameter", id: "format", parameter: "lang" },
  ]);
  const opts = {
    promptValues: { format: { lang: "中文" } },
    fixedTools: ["fixed"],
  };
  const { reactive } = await import("vue");
  const ready = inspectExtensionSelection(
    catalog,
    [...selected, "notes"],
    reactive(opts),
  );
  assert.deepEqual(ready, {
    issues: [],
    request: {
      extensions: ["review", "format", "notes"],
      extensionRevision: 7,
      promptValues: opts.promptValues,
    },
  });
  assert.deepEqual(
    inspectExtensionSelection(catalog, ["off", "gone", "off"], opts).issues.map(
      (i) => i.kind,
    ),
    ["unavailable", "unknown", "duplicate", "unexpected-values"],
  );
  assert.equal(
    inspectExtensionSelection(catalog, ["format"], {
      promptValues: { format: { lang: "en", extra: "x" } },
    }).issues[0].kind,
    "unknown-parameter",
  );
  assert.deepEqual(selected, ["review", "format"]);
});

test("Bot settings remain separate from turn overrides and missing defaults can be removed", async () => {
  const { inspectBotExtensionSelection } = await import("@shiluyuan/agent-ui-kit/core");
  const catalog = { revision: 2, botDefaults: ["missing", "review"], items: [item] };
  const changes = [];
  const props = { catalog, onSetBotDefaults: (...args) => changes.push(args) };
  for (const html of [
    renderToStaticMarkup(React.createElement(ReactList, props)),
    await renderToString(createSSRApp(() => h(VueList, props))),
  ]) {
    assert.match(html, /Remove missing Bot default · missing/);
    assert.match(html, /Use by default for this Bot/);
  }
  const controls = extensionControls(props);
  controls.missing[0].remove();
  controls.items[0].switches[0].change(false);
  assert.deepEqual(changes, [[["review"], 2], [["missing"], 2]]);
  assert.deepEqual(inspectBotExtensionSelection(catalog).issues.map(i => i.kind), ["unknown", "unavailable"]);
  assert.deepEqual(inspectBotExtensionSelection(catalog, []).request, { extensionRevision: 2, extensions: [] });
  const ready = { ...catalog, botDefaults: ["review"], items: [{ ...item, available: true, enabled: true }] };
  assert.deepEqual(inspectBotExtensionSelection(ready).request, { extensionRevision: 2 });
  assert.deepEqual(inspectBotExtensionSelection(ready, ["review"]).request, { extensionRevision: 2, extensions: ["review"] });
  assert.equal(inspectBotExtensionSelection({ ...ready, botDefaults: undefined }).request, undefined);
});
