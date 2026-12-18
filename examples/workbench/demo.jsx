import { createRoot } from "react-dom/client";
import { createApp, h, shallowRef } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
import {
  createProductProfile,
  replayEvents,
  selectTimeline,
} from "@shiluyuan/agent-ui-kit/core";

// Synthetic, deterministic replay. Durations represent recorded milestones.
const thought = {
  messageId: "sources",
  visibility: "public-summary",
  text: "核对投诉分类口径，按工单去重统计。",
};
const conclusion = "正式投诉 **36 件**，占全部反馈的 **30%**。";
const answer =
  conclusion +
  "\n\n## 按反馈类型汇总\n\n| 类型 | 工单数 | 占比 |\n|:--|--:|--:|\n| 正式投诉 | 36 | 30% |\n| 其他反馈 | 84 | 70% |\n\n### 统计口径\n\n按工单编号去重，排除测试记录。";
const entries = [
  [0, "run.started", {}],
  [1, "reasoning.delta", thought],
  [2, "reasoning.completed", thought],
  [3, "tool.started", { callId: "kb", name: "find_knowledge", input: {} }],
  [
    4,
    "tool.completed",
    { callId: "kb", status: "failed", output: "fixture-only" },
  ],
  [
    4,
    "message.completed",
    {
      messageId: "note",
      role: "assistant",
      phase: "commentary",
      text: "知识库未响应，改用已核准的分类字段。",
    },
  ],
  [4, "tool.started", { callId: "q", name: "run_sql", input: {} }],
  [
    5,
    "tool.completed",
    { callId: "q", status: "succeeded", output: "fixture-only" },
  ],
  [5, "message.delta", { role: "assistant", messageId: "a", text: conclusion }],
  [6, "message.completed", { role: "assistant", messageId: "a", text: answer }],
  [6, "run.status", { status: "succeeded" }],
];
function model(stage, events) {
  const state = replayEvents(
    "s",
    entries
      .filter(([i]) => i <= stage)
      .map(([, type, data], i) => ({
        version: 1,
        sequence: i + 1,
        id: "e" + i,
        sessionId: "s",
        runId: "r",
        type,
        data,
        createdAt: new Date(1700000000000 + i * 500).toISOString(),
      })),
  );
  const profile = createProductProfile({ events, layout: "workbench" });
  const timing = {
    sessionId: "s",
    runId: "r",
    durationMs: stage === 6 ? 8100 : null,
    spans: [
      {
        kind: "reasoning",
        id: "sources",
        durationMs: stage >= 2 ? 1000 : null,
      },
      { kind: "tool", id: "kb", durationMs: stage >= 4 ? 1300 : null },
      { kind: "tool", id: "q", durationMs: stage >= 5 ? 2600 : null },
    ],
  };
  const process = {
    describeTool: (t) =>
      t.id === "kb"
        ? {
            preview: "分类口径",
            arguments: "关键词 = 正式投诉",
            result: stage >= 4 ? "连接超时" : undefined,
          }
        : {
            preview: "feedback · 按类型汇总",
            arguments: "来源 = feedback",
            result: stage >= 5 ? "返回 2 行" : undefined,
          },
  };
  const evidence = {
    state,
    runId: "r",
    records: profile.events.includes("tool.completed")
      ? [
          {
            sessionId: "s",
            runId: "r",
            callId: "q",
            statementId: "q1",
            purpose: "统计各类反馈的去重工单数",
            supportsAnswer: true,
            executedSql:
              "SELECT category, COUNT(DISTINCT ticket_id) AS tickets\nFROM feedback\nWHERE is_test = 0\nGROUP BY category",
          },
        ]
      : [],
    onResult: () => notice("示例结果 · 正式投诉 36 件，其他反馈 84 件"),
    onQuery: () => notice("示例查询台 · 已选择只读语句 q1，未执行查询"),
  };
  return { state, ui: profile.ui, timing, process, evidence };
}
function ReactDemo({ data: { ui, state, process, timing, evidence } }) {
  return (
    <R.AgentUI {...ui} theme="light" labels={{ assistant: "数据助手" }}>
      <R.Conversation
        state={state}
        process={process}
        timingForRun={() => timing}
        preparingRunId="r"
      />
      <R.ExecutionEvidence {...evidence} />
    </R.AgentUI>
  );
}
function vueDemo({ ui, state, process, timing, evidence }) {
  const { rows } = selectTimeline(state, ui);
  return h(
    V.AgentUI,
    { ...ui, theme: "light" },
    {
      default: () => [
        ...(rows.length
          ? rows.map((row) =>
              row.kind === "process"
                ? h(V.ProcessTimeline, {
                    key: row.key,
                    process: {
                      ...process,
                      state,
                      runId: "r",
                      entries: row.entries,
                      timing,
                    },
                  })
                : h(
                    V.Message,
                    { key: row.key, entry: row.entry, label: "数据助手" },
                    { default: () => [h(Markdown, { text: row.entry.text })] },
                  ),
            )
          : [
              h(V.ProcessTimeline, {
                process: { state, runId: "r", preparing: true },
              }),
            ]),
        h(V.ExecutionEvidence, { evidence }),
      ],
    },
  );
}
const $ = (id) => document.getElementById(id);
const notice = (text) => {
  $("notice").textContent = text;
};
const framework =
  new URLSearchParams(location.search).get("framework") === "vue"
    ? "vue"
    : "react";
$("framework").value = framework;
$("framework").onchange = (e) =>
  (location.search = "?framework=" + e.target.value);
let draw;
if (framework === "react") {
  const root = createRoot($("app"));
  draw = (data) => root.render(<ReactDemo data={data} />);
} else {
  const active = shallowRef(null);
  createApp({ setup: () => () => active.value && vueDemo(active.value) }).mount(
    "#app",
  );
  draw = (data) => {
    active.value = data;
  };
}
let timer;
function change(stage) {
  notice("");
  $("stage").value = stage;
  draw(model(stage, $("events").value));
}
$("events").onchange = $("stage").oninput = () => {
  clearInterval(timer);
  change(+$("stage").value);
};
$("play").onclick = () => {
  clearInterval(timer);
  let stage = 0;

  change(stage);
  timer = setInterval(() => {
    change(++stage);
    if (stage === 6) clearInterval(timer);
  }, 1400);
};
change(6);
