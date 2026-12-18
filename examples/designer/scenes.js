import {
  replayEvents,
  selectTimeline,
  resolveAgentDesign,
} from "@shiluyuan/agent-ui-kit/core";

export const steps = [
  "准备回复",
  "思考中",
  "检索知识",
  "再次思考",
  "读取知识",
  "整理依据",
  "输出结论",
  "回答完成",
];
const thoughts = [
  "Current space: risk:v1. Search knowledge for 正式投诉 vs 引导投诉 classification. Use kb3_find_knowledge.",
  "已定位分类规则，继续核对来源字段、投诉类型和统计口径。",
  "两张口径卡片已核对，准备整理差异。",
];
const lookup = [
  {
    name: "kb3_find_knowledge",
    preview:
      "aspects : [ 正式投诉 , 引导投诉 ] , data_scope : risk:v1 , question : 正式投诉与引导投诉的分类关系和区分口径 …",
    arguments:
      "aspects = [正式投诉, 引导投诉]\ndata_scope = risk:v1\nquestion = 正式投诉与引导投诉的分类关系和区分口径",
    result: "命中 3 张相关卡片，包含分类规则、来源字段、投诉类型枚举。",
  },
  {
    name: "kb3_get_knowledge",
    preview:
      "data_scope : risk:v1 , purpose : 确认正式投诉与引导投诉的分类关系、来源表和区分口径 , targets : [ id : ca …",
    arguments: "data_scope = risk:v1\ntargets = [card_01, card_02, card_03]",
    result: "已读取 3 张口径卡片，分类规则和字段定义一致。",
  },
];
const sql =
  "SELECT category, COUNT(DISTINCT ticket_id) AS tickets\nFROM demo_feedback\nWHERE is_test = 0\nGROUP BY category";
const query = [
  {
    name: "read_schema",
    preview:
      "table : demo_feedback , fields : [ ticket_id , category , is_test ]",
    arguments: "table = demo_feedback",
    result: "存在工单编号、类别和测试标记。",
  },
  {
    name: "execute_sql",
    preview: "按反馈类别统计去重工单数",
    arguments: sql,
    result: "正式投诉 36 件，其他反馈 84 件。",
  },
];
export function scene(design, stage, scenario, review, act) {
  const cfg = resolveAgentDesign(design),
    rows = [];
  const data = scenario === "sql",
    error = scenario === "error",
    pure = scenario === "simple";
  const info = data ? query : lookup,
    duration = [1000, 2000, 1000],
    times = [1300, 2600];
  const conclusion = data
    ? "正式投诉 **36 件**，占全部反馈的 **30%**。"
    : pure
      ? "可以在数据空间中按关键词检索口径卡片。"
      : error
        ? "第二次检索超时，暂时无法核实分类依据。"
        : "这组示例按**投诉来源**区分正式投诉与引导投诉，按工单编号去重。";
  const answer =
    conclusion +
    (data
      ? "\n\n## 反馈构成\n\n| 类型 | 工单数 | 占比 |\n|:--|--:|--:|\n| 正式投诉 | 36 | 30% |\n| 其他反馈 | 84 | 70% |\n\n### 计算口径\n\n剔除测试记录，按工单编号去重。"
      : error || pure
        ? ""
        : "\n\n## 分类口径\n\n| 类型 | 识别依据 | 统计方式 |\n|:--|:--|:--|\n| 正式投诉 | 用户主动发起 | 按工单去重 |\n| 引导投诉 | 经引导后发起 | 按工单去重 |\n\n### 参考依据\n\n投诉分类规则、来源字段说明与投诉类型枚举。");
  const add = (type, payload) =>
    rows.push({
      type,
      data: payload,
      id: "e" + rows.length,
      version: 1,
      sessionId: "demo",
      runId: "r",
      sequence: rows.length + 1,
      createdAt: new Date(1700000000000 + 1000 * rows.length).toISOString(),
    });
  const spans = [];
  add("run.started", {});
  const thought = (i, start) => {
    if (stage < start) return;
    const messageId = "summary" + i,
      text = pure
        ? "查阅使用说明。"
        : data
          ? [
              "核对工单分类口径。",
              "已确认字段，按类别统计工单。",
              "核对占比和合计。",
            ][i]
          : error && i === 2
            ? "读取超时，缺少可核实依据。"
            : thoughts[i];
    const payload = { messageId, text, visibility: "public-summary" };
    add("reasoning.delta", payload);
    if (stage > start) {
      add("reasoning.completed", payload);
      spans.push({ kind: "reasoning", id: messageId, durationMs: duration[i] });
    }
  };
  thought(0, 1);
  if (!pure)
    for (let i = 0; i < 2; i++) {
      const begin = 2 + 2 * i;
      if (stage < begin) break;
      const text = data
        ? [
            "先检查数据表中的反馈类型和工单编号。",
            "查询各类工单数，排除测试记录。",
          ][i]
        : [
            "我在 risk:v1 空间检索“正式投诉与引导投诉”相关业务口径知识卡，再精读命中的卡片。",
            "命中三张最相关卡片（正式/引导来源规则、source_type 区分、投诉类型枚举），现在精读。",
          ][i];
      add("message.completed", {
        messageId: "note" + i,
        phase: "commentary",
        text,
        role: "assistant",
      });
      const callId = String(i);
      add("tool.started", { callId, name: info[i].name, input: {} });
      if (stage > begin) {
        add("tool.completed", {
          callId,
          status: error && i === 1 ? "failed" : "succeeded",
          output: null,
        });
        spans.push({ kind: "tool", id: callId, durationMs: times[i] });
      }
      thought(i + 1, begin + 1);
    }
  if (stage >= 6)
    add("message.delta", {
      messageId: "answer",
      role: "assistant",
      text: conclusion,
    });
  if (stage === 7) {
    add("message.completed", {
      messageId: "answer",
      role: "assistant",
      text: answer,
    });
    add("run.status", { status: "succeeded" });
  }
  const state = replayEvents("demo", rows);
  const process = {
    ...cfg.process,
    state,
    runId: "r",
    preparing: stage === 0,
    timing: {
      sessionId: "demo",
      runId: "r",
      durationMs: stage === 7 ? (pure ? 1800 : 41900) : null,
      spans,
    },
    notice:
      !data && cfg.ui.display.commentary === "shown"
        ? "数据空间已更新，历史对话保留"
        : undefined,
    initialDisclosure: review
      ? { process: true, summaries: ["summary0"] }
      : undefined,
    describeTool: (t) => ({
      ...info[+t.id],
      previewTruncated: !data,
      result:
        t.status === "succeeded"
          ? info[+t.id].result
          : t.status === "failed"
            ? "知识库读取超时"
            : undefined,
    }),
  };
  const evidence =
    data && cfg.evidence.enabled
      ? {
          state,
          runId: "r",
          initiallyOpen: cfg.evidence.initiallyOpen,
          records: [
            {
              sessionId: "demo",
              runId: "r",
              callId: "1",
              statementId: "s1",
              purpose: "按反馈类别统计去重工单数",
              executedSql: sql,
              supportsAnswer: true,
            },
          ],
          onResult: () => act("result", info[1].result),
          onQuery: () => act("query", sql),
        }
      : null;
  return {
    rows: selectTimeline(state, cfg.ui).rows,
    ui: cfg.ui,
    process,
    evidence,
    observed: rows.filter(cfg.accepts).map((r) => r.type),
  };
}
