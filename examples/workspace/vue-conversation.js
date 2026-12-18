import { ProcessTimeline } from "@shiluyuan/agent-ui-kit/vue";
import { design } from "../design.js";
import { defineComponent, h, ref, watch, withDirectives } from "vue";
import {
  ActivityCard,
  ApprovalCard,
  ArtifactCard,
  InteractionCard,
  Message,
  ReasoningCard,
  ToolCallCard,
  UsageCard,
  usePagedTimeline,
  vTimelineAnchor,
} from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
import { post } from "./transport.js";

export const cardLabels = {
  answer: "提交回答",
  pending: "等待确认",
  unconfirmed: "未确认送达，请核对记录。",
  retry: "重试",
  usage: "用量",
  summary: "公开思考摘要",
  output: "输出",
  artifact: "打开产物",
  unknown: "结果未知",
};
const connectionLabels = {
  connecting: "正在连接…",
  disconnected: "连接已断开，正在重试…",
  "authentication-required": "请重新登录以继续此会话。",
  forbidden: "当前账号没有此会话的访问权限。",
};
const resolve = (request) => post("/resolve", request);
const cards = {
  reasoning: ReasoningCard,
  tool: ToolCallCard,
  activity: ActivityCard,
  usage: UsageCard,
};

function renderEntry(sessionId, entry, assistant) {
  const props = { key: entry.key, entry };
  switch (entry.kind) {
    case "message": {
      const label = { user: "你", assistant, system: "系统" }[entry.role];
      return h(Message, { ...props, label }, () =>
        h(Markdown, { text: entry.text }),
      );
    }
    case "approval":
      return h(ApprovalCard, { ...props, sessionId, resolveApproval: resolve });
    case "interaction":
      return h(InteractionCard, { ...props, sessionId, answer: resolve });
    case "artifact":
      return h(ArtifactCard, { ...props, sessionId });
    default:
      return cards[entry.kind] ? h(cards[entry.kind], props) : null;
  }
}

export const Conversation = defineComponent({
  props: ["live", "assistant", "mode", "collapsed", "preset"],
  setup(props, { slots }) {
    const { timeline, showEarlier } = usePagedTimeline(
      () => props.live.state,
      60,
    );
    const transcript = ref(null);
    let follow = true;
    watch(
      () => [props.live.state, props.mode, props.collapsed, props.preset],
      () => {
        const box = transcript.value;
        if (follow && box) box.scrollTop = box.scrollHeight;
      },
      { flush: "post" },
    );
    return () => {
      const { connection, state } = props.live;
      const { rows, hasEarlier } = timeline.value;
      const render = (entry) =>
        renderEntry(state.sessionId, entry, props.assistant);
      const failures = [...state.runs.values()].filter(
        (run) =>
          run.status === "failed" || run.status === "interrupted" || run.error,
      );
      const history = h(
        "section",
        { class: "auk-conversation", "aria-label": "消息" },
        [
          connection !== "connected" &&
            h("p", { role: "status" }, connectionLabels[connection]),
          connection === "connected" &&
            !rows.length &&
            !failures.length &&
            slots.empty?.(),
          hasEarlier &&
            h(
              "button",
              { type: "button", onClick: showEarlier },
              "加载更早的消息",
            ),
          ...rows.map((row) =>
            row.kind === "entry"
              ? render(row.entry)
              : design
                ? h(ProcessTimeline, {
                    key: row.key,
                    process: {
                      ...design.process,
                      state,
                      runId: row.runId,
                      entries: row.entries,
                    },
                  })
                : h("details", { key: row.key, class: "auk-process" }, [
                    h("summary", "处理步骤 (" + row.entries.length + ")"),
                    ...row.entries.map(render),
                  ]),
          ),
          ...failures.map((run) =>
            h(
              "p",
              { role: "alert", key: run.id, "data-run-id": run.id },
              run.error ||
                (run.status === "interrupted" ? "任务已中断" : "任务执行失败"),
            ),
          ),
        ],
      );
      return h(
        "div",
        {
          ref: transcript,
          onScroll: ({ currentTarget: box }) => {
            follow = box.scrollHeight - box.scrollTop - box.clientHeight < 56;
          },
        },
        [withDirectives(history, [[vTimelineAnchor, state.sessionId]])],
      );
    };
  },
});
