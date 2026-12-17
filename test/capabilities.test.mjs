import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  capabilityCenterView,
  capabilityScopeKey,
  createCapabilityFilter,
} from "@shiluyuan/agent-ui-kit/core";
import {
  CapabilityCenter,
  capabilityZhCN,
} from "@shiluyuan/agent-ui-kit/react";

const scope = { botId: "a:b", conversationId: "c", mode: "chat" };
const skill = {
  kind: "skill",
  id: "summarize",
  label: "整理报告",
  state: "blocked",
  description: "Draft a report",
  requires: [
    { kind: "mcp", id: "drive" },
    { kind: "tool", id: "missing" },
  ],
  issues: [
    { state: "blocked", code: "missing_scope", message: "需要读取权限。" },
  ],
};
const report = {
  scope,
  revision: "revision:1",
  items: [
    skill,
    {
      kind: "tool",
      id: "drive",
      label: "导出",
      state: "disabled",
      issues: [],
      requires: [],
    },
    {
      kind: "mcp",
      id: "drive",
      label: "云盘",
      state: "unavailable",
      issues: [],
      requires: [],
    },
    {
      kind: "model",
      id: "default",
      label: "Flash",
      state: "ready",
      active: true,
      issues: [],
      requires: [],
    },
  ],
};
const view = (filter = {}) =>
  capabilityCenterView(
    { report, labels: capabilityZhCN },
    { ...createCapabilityFilter(), ...filter },
  );

test("capabilities filter by kind and state while resolving dependencies against the full catalog", () => {
  const all = view();
  assert.equal(all.filtered, false);
  assert.equal(new Set(all.rows.map((r) => r.key)).size, 4);
  assert.deepEqual(
    all.rows.map((r) => r.item),
    report.items,
  );
  for (const search of [
    "  ＤＲＡＦＴ 云盘  ",
    "SUMMARIZE",
    "读取权限",
    "missing_scope",
    "missing",
  ]) {
    const filtered = view({ kind: "skill", state: "blocked", search });
    assert.equal(filtered.count, "1 / 4");
    assert.equal(filtered.rows[0].item, skill);
    assert.deepEqual(filtered.rows[0].dependencies, [
      "MCP · 云盘 · 不可用",
      "工具 · missing",
    ]);
  }
  const none = view({ kind: "tool", state: "ready" });
  assert.equal(none.count, "0 / 4");
  assert.equal(none.empty, capabilityZhCN.noMatches);
});

test("scope identity separates bots, conversations and modes without resetting on refresh", () => {
  const key = capabilityScopeKey(report);
  assert.equal(capabilityScopeKey({ ...report, revision: "new" }), key);
  for (const change of [
    { botId: "a", conversationId: "b:c" },
    { mode: "task" },
    { conversationId: "other" },
  ]) {
    assert.notEqual(
      capabilityScopeKey({ ...report, scope: { ...scope, ...change } }),
      key,
    );
  }
});

test("capability actions bind the exact item and report revision and enforce disabled/busy guards", () => {
  const calls = [];
  const props = {
    report,
    onAction: (...args) => calls.push(args),
    actions: (item) =>
      item === skill
        ? [
            { id: "connect", label: "连接" },
            { id: "edit", label: "修改", disabled: true },
          ]
        : [],
  };
  const [connect, edit] = capabilityCenterView(props).rows[0].actions;
  assert(!connect.disabled);
  assert(edit.disabled);
  edit.run();
  for (const change of [{ busy: true }, { onAction: undefined }]) {
    const [blocked] = capabilityCenterView({ ...props, ...change }).rows[0]
      .actions;
    assert(blocked.disabled);
    blocked.run();
  }
  assert.deepEqual(calls, []);
  connect.run();
  assert.deepEqual(calls, [[skill, "connect", "revision:1"]]);
});

test("React SSR exposes labelled native controls and renders untrusted capability strings as text", () => {
  const markup = renderToStaticMarkup(
    createElement(CapabilityCenter, {
      report: {
        ...report,
        items: [
          {
            ...skill,
            label: "<script>",
            description: "<svg onload=x>",
            issues: [{ ...skill.issues[0], message: "<img src=x>" }],
          },
          ...report.items.slice(1),
        ],
      },
      labels: capabilityZhCN,
      actions: () => [{ id: "open", label: "<b>配置</b>" }],
    }),
  );
  assert.match(markup, /<section[^>]*aria-label="能力中心"/);
  assert.match(markup, /<input[^>]*aria-label="搜索能力"/);
  assert.match(markup, /<select aria-label="分类"/);
  assert.match(markup, /<select aria-label="状态"/);
  assert.match(markup, /<details><summary>查看详情<\/summary>/);
  assert.match(markup, /<button[^>]*type="button"[^>]*disabled/);
  assert.match(markup, /使用中/);
  for (const tag of ["script", "svg", "img", "b"]) {
    assert(markup.includes("&lt;" + tag));
    assert(!markup.includes("<" + tag + ">"));
  }
  assert.doesNotMatch(markup, /<script|<svg|<img|revision:1|a:b/);
});

test("React SSR renders a distinct empty report without actions or inferred permissions", () => {
  const empty = renderToStaticMarkup(
    createElement(CapabilityCenter, {
      report: { ...report, items: [] },
      labels: { empty: "还没有能力。" },
      actions: assert.fail,
    }),
  );
  assert.match(empty, /还没有能力。/);
  assert.match(empty, /role="status">0 \/ 0/);
  assert.doesNotMatch(empty, /<button|<li|<details/);
});
