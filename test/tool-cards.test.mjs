import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  createToolCardRegistry, resolveToolCard, sortToolTable, toolCardText, toolTablePage,
} from "../dist/core/tool-cards.js";
import { ToolOutputCard as ReactCard } from "../dist/react/tool-cards.js";
import { ToolOutputCard as VueCard } from "../dist/vue/tool-cards.js";

const tools = { sales: "table", counts: "chart", report: "file", preview: "web", receipt: "custom" };
const registry = createToolCardRegistry(tools);
const props = (name, output, status = "succeeded") => ({
  sessionId: "session-1", registry,
  entry: { kind: "tool", key: "t:1", runId: "run", id: "1", status, name, output, partial: "" },
});
const table = { columns: ["Name", "Value"], rows: Array.from({ length: 11 }, (_, i) => ["row-" + i, 11 - i]) };

test("exact host registration is immutable and only successful results receive cards", () => {
  const local = { ...tools };
  const registry = createToolCardRegistry(local);
  local.sales = "custom";
  assert.equal(registry.lookup("sales"), "table");
  assert.equal(registry.lookup("toString"), undefined);
  assert.throws(() => createToolCardRegistry({ sales: "html" }));
  for (const [name, status] of [["Sales", "succeeded"], ["receipt", "denied"], ["report", "unknown"], ["sales", "failed"]])
    assert.equal(resolveToolCard(props(name, table, status)).kind, "text");
});

test("table sort is numeric, stable and page-bounded, without mutating replay data", () => {
  const card = resolveToolCard(props("sales", table));
  const order = sortToolTable({ page: 1 }, 1);
  assert.deepEqual(order, { page: 0, column: 1, direction: "ascending" });
  assert.equal(toolTablePage(card, order).rows[0][1], 1);
  assert.deepEqual(toolTablePage(card, { ...order, page: 999 }).rows, [["row-0", 11]]);
  assert.equal(toolTablePage(card, sortToolTable(order, 1)).rows[0][1], 11);
  assert.equal(table.rows[0][1], 11);
  const ties = resolveToolCard(props("sales", { ...table, rows: [["c", null], ["b", 1], ["a", 1]] }));
  assert.deepEqual(toolTablePage(ties, order).rows, [["b", 1], ["a", 1], ["c", null]]);
});

test("reject malformed or excessive payloads and bound text traversal before stringification", () => {
  for (const bad of [
    { ...table, columns: ["x", "x"] }, { ...table, rows: new Array(2) },
    { ...table, rows: Array(501).fill(["a", 1]) }, { ...table, rows: [[1, {}]] },
    { ...table, rows: [["a".repeat(513), 1]] }, { ...table, rows: [[1]] },
    { columns: Array.from({ length: 17 }, (_, i) => String(i)), rows: [] },
  ]) assert.equal(resolveToolCard(props("sales", bad)).kind, "text");
  for (const value of [Infinity, NaN, "1", {}])
    assert.equal(resolveToolCard(props("counts", { points: [{ label: "x", value }] })).kind, "text");
  const cycle = { values: Array(500).fill("a".repeat(6000)) };
  cycle.self = cycle;
  for (const v of ["x".repeat(5000), cycle, [cycle], { toJSON() { throw Error("unsafe"); } }])
    assert.ok(toolCardText(v).length <= 4096);
  assert.equal(resolveToolCard(props("counts", { points: [{ label: "x", value: 0 }] })).points[0].width, "0%");
});

test("resource request is scoped to the session and excludes untrusted links and metadata", () => {
  const payload = { title: "report", resourceId: "p-1", version: 2, url: "javascript:alert(1)", sessionId: "other" };
  assert.deepEqual(resolveToolCard(props("report", payload)).request, {
    sessionId: "session-1", runId: "run", callId: "1", tool: "report", kind: "file", resourceId: "p-1", version: 2,
  });
  for (const bad of [{ version: 0 }, { version: 1.5 }, { resourceId: "../file" }, { resourceId: "https://example.test" }, { resourceId: "javascript:alert(1)" }])
    assert.equal(resolveToolCard(props("preview", { ...payload, ...bad })).kind, "text");
});

for (const [name, render] of [
  ["React", p => renderToStaticMarkup(createElement(ReactCard, p))],
  ["Vue", p => renderToString(createSSRApp({ render: () => h(VueCard, p) }))],
]) {
  test(name + " paginates large tables, renders charts, and escapes text", async () => {
    const html = await render({ ...props("sales", table), labels: { next: "下一页" } });
    assert.match(html, /row-9/);
    assert.doesNotMatch(html, /row-10/);
    assert.match(html, /下一页/);
    const chart = await render(props("counts", { points: [{ label: "<script>", value: -2 }, { label: "Y", value: 4 }] }));
    assert.match(chart, /width:\s*50%/);
    assert.match(chart, /&lt;script&gt;/);
    assert.match(chart, /-2/);
    assert.match(await render(props("unregistered", "<img src=x>")), /&lt;img src=x&gt;/);
  });
  test(name + " never opens resources during replay and renders custom cards only by opt-in", async () => {
    let calls = 0;
    for (const tool of ["preview", "report"]) {
      const p = props(tool, { resourceId: "safe", title: "<a>Preview", url: "https://example.test" });
      assert.doesNotMatch(await render(p), /<button/);
      const html = await render({ ...p, openResource: () => { calls++; } });
      assert.match(html, /<button/);
      assert.doesNotMatch(html, /<a|<iframe|href=|src=|example.test/);
    }
    const renderCustom = () => { calls++; return "custom receipt"; };
    await render({ ...props("other", { kind: "custom" }), renderCustom });
    assert.equal(calls, 0);
    assert.match(await render({ ...props("receipt", 1), renderCustom }), /custom receipt/);
    assert.equal(calls, 1);
    assert.match(await render({ ...props("receipt", "fallback"), renderCustom: () => { throw Error("secret"); } }), /fallback/);
  });
}
