import { createElement as react } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h as vue } from "vue";
import { createConversationWorkspace } from "@shiluyuan/agent-ui-kit/core";
import * as ReactKit from "@shiluyuan/agent-ui-kit/react";
import * as VueKit from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";
import "../../examples/workspace/sessions/style.css";
import { fixture, scope, row, windowPage, turn } from "./session-fixture.mjs";

let allowed = true,
  running = true;
const data = {
  columns: ["区域", "工单"],
  rows: [
    ["华北", 128],
    ["华南", 71],
  ],
};
const report = {
  data,
  sql: "SELECT region, count(*) FROM tickets GROUP BY region",
  references: [{ title: "月报", location: "第 3 页", excerpt: "含已解决工单" }],
  changes: [{ path: "count.sql", before: "COUNT(distinct region)", after: "COUNT(*)" }],
  note: "<img src=x onerror=alert(1)>",
  query: "untrusted",
};
const files = ["7", "8"].map((version) => ({ name: "工单.json", resourceId: "report", version }));
const entries = [
  ["reasoning.delta", { messageId: "m", visibility: "public-summary", text: "正在核对数据" }],
  ["reasoning.completed", { messageId: "hidden", text: "private-reasoning" }],
  [
    "reasoning.completed",
    { messageId: "m", visibility: "public-summary", text: "已核对 2 个区域" },
  ],
  [
    "activity.snapshot",
    { activityId: "a", revision: 1, status: "succeeded", title: "检查数据口径" },
  ],
  [
    "tool.started",
    {
      callId: "t",
      name: "读取报表",
      input: { visibility: "public-summary", summary: "筛选本月", credentials: "private-token" },
    },
  ],
  ["tool.progress", { callId: "t", completed: 1, total: 2, message: "private-output" }],
  [
    "tool.completed",
    {
      callId: "t",
      status: "succeeded",
      output: { visibility: "public-summary", summary: "读取 2 行", raw: "private-result" },
    },
  ],
].map(([type, data], i) => ({
  type,
  data,
  runId: "rA",
  sessionId: "A",
  sequence: i + 1,
  createdAt: new Date(1000 + i * 1000).toISOString(),
}));
const cursors = [];
const host = fixture({
  listSessions: async () => {
    if (!allowed) throw { status: 403 };
    return {
      revision: 1,
      nextCursor: null,
      groups: [],
      items: [row("A", { title: "区域工单月报", starred: true, unread: false })],
    };
  },
  readTurnWindow: async () =>
    windowPage("A", {
      items: [
        turn("A", {
          status: running ? "running" : "succeeded",
          files: running ? [] : files,
          question: "汇总本月工单",
          answer: running ? null : "两区共处理 199 份工单。",
          lastSequence: running ? 6 : 10,
        }),
      ],
    }),
  readRunDetails: async ({ after = 0 }) => {
    cursors.push(after);
    const through = running ? 6 : 10;
    return {
      through,
      nextCursor: null,
      events: entries.filter((e) => e.sequence > after && e.sequence <= through),
    };
  },
  readResult: async (req) => ({
    ...req,
    name: files[0].name,
    mediaType: "application/json",
    content: {
      ...report,
      data:
        req.version === "7"
          ? data
          : {
              ...data,
              rows: [
                ["华北", 140],
                ["华南", 71],
              ],
            },
    },
  }),
});
const workspace = createConversationWorkspace({ ...scope, host });
window.scenario = {
  cursors,
  finish: () => {
    running = false;
    return workspace.jump();
  },
  deny: () => {
    allowed = false;
    return workspace.refresh();
  },
};
async function mount() {
  await workspace.refresh();
  await workspace.select("A");
  const root = document.querySelector("main");
  const props = { workspace, options: { configure: true, liveProcess: true } };
  const isVue = new URLSearchParams(location.search).get("framework") === "vue";
  const h = isVue ? vue : react;
  const Kit = isVue ? VueKit : ReactKit;
  function screen() {
    return h("div", { [isVue ? "class" : "className"]: "session-screen" }, [
      h("header", { key: "header" }, [
        h("strong", { key: "title" }, "会话工作台"),
        h("small", { key: "mode" }, (isVue ? "Vue" : "React") + " · 过程与结果测试数据"),
      ]),
      h("aside", { key: "sessions" }, h(Kit.SessionNavigator, { workspace })),
      h("main", { key: "history" }, h(Kit.TurnHistory, props)),
      h("footer", { key: "draft" }, h(Kit.WorkspaceComposer, { workspace })),
    ]);
  }
  if (isVue) createApp({ render: () => vue(Kit.AgentUI, { theme: "light" }, screen) }).mount(root);
  else createRoot(root).render(react(Kit.AgentUI, { theme: "light" }, screen()));
}
void mount();
