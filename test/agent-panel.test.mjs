import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";

const render = (props) => Promise.all([
  renderToStaticMarkup(createElement(R.AgentPanel, props, "content")),
  renderToString(createSSRApp({ render: () => h(V.AgentPanel, props, () => "content") })),
]);

test("React and Vue panels keep content mounted without inventing host actions", async () => {
  for (const collapsed of [false, true]) {
    for (const html of await render({ mode: "side", collapsed })) {
      assert.match(html, /content/);
      assert.doesNotMatch(html, /<button|separator|auk-agent-panel-bar/);
      assert.equal(/<section [^>]*\bhidden/.test(html), collapsed);
    }
  }
});

test("panel labels, bounded width and optional switches agree before hydration", async () => {
  const props = {
    mode: "side", title: "审阅 <b>", labels: { main: "主对话", expand: "展开", resize: "宽度" },
    sideWidth: Infinity, minSideWidth: NaN, maxSideWidth: 360,
    onSideWidthChange: assert.fail, onModeChange: assert.fail, onCollapsedChange: assert.fail,
  };
  for (const html of await render(props)) {
    assert.match(html, /审阅 &lt;b&gt;/);
    for (const attribute of ['data-action="main"', 'aria-label="主对话"', 'aria-expanded="true"',
      'aria-label="宽度"', 'aria-valuemin="280"', 'aria-valuemax="360"', 'aria-valuenow="360"'])
      assert.ok(html.includes(attribute), attribute);
    assert.doesNotMatch(html, /Infinity|NaN|<b>/);
  }
  for (const html of await render({ ...props, collapsed: true })) {
    assert.match(html, /aria-label="展开"/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /auk-agent-panel-body" hidden/);
    assert.doesNotMatch(html, /separator|data-action="main"/);
  }
  for (const html of await render({ ...props, mode: "main" })) {
    assert.match(html, /data-action="side"/);
    assert.doesNotMatch(html, /separator|inline-size/);
  }
});
