import { createApp, h, ref } from "vue";
import { AgentUI, Composer } from "@shiluyuan/agent-ui-kit/vue";

window.intents = [];
window.drafts = [];
const session = ref("a");
const actions = {
  async pickAttachments() {
    if (session.value === "b")
      return new Promise((resolve) => {
        window.resolvePicker = () =>
          resolve([{ resourceId: "late", label: "Old" }]);
      });
    const file = { resourceId: "file", label: "Context" };
    return [file, file];
  },
  async send(intent) {
    window.intents.push(intent);
    if (window.intents.length === 1) throw Error("Connection interrupted");
  },
  async cancel(intent) {
    window.intents.push(intent);
  },
};
createApp({
  render: () =>
    h(
      AgentUI,
      {
        labels: {
          input: "消息",
          attach: "添加上下文",
          send: "发送",
          stop: "停止",
        },
      },
      () => [
        h(Composer, {
          actions,
          sessionId: session.value,
          runId: "run",
          receiptTimeoutMs: 40,
          capabilities: { send: true, cancel: true, pickAttachments: true },
          onDraftChange: (draft) => window.drafts.push(draft),
        }),
        h(
          "button",
          {
            onClick: () => {
              session.value = session.value === "a" ? "b" : "a";
            },
          },
          "Switch",
        ),
      ],
    ),
}).mount("main");
