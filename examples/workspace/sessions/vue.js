import { createApp, h, ref } from "vue";
import {
  AccountInbox,
  AgentUI,
  SessionNavigator,
  QuestionNavigator,
  TurnHistory,
  WorkspaceComposer,
  AnswerSharePreview,
} from "@shiluyuan/agent-ui-kit/vue";
import { connect, engine } from "./workspace.js";
const workspace = connect();
const historyOptions = { configure: true, liveProcess: true };
createApp({
  setup() {
    const side = ref(false);
    return () =>
      h(AgentUI, { theme: "light" }, () =>
        h("div", { class: "session-screen", "data-side": String(side.value) }, [
          h("header", [
            h("strong", "会话工作台"),
            h("small", engine),
            h(
              "button",
              {
                onClick: () => {
                  side.value = !side.value;
                },
              },
              side.value ? "主对话" : "移至侧栏",
            ),
          ]),
          h("aside", [h(SessionNavigator, { workspace })]),
          h("main", [
            h(AccountInbox, { inbox: workspace.inbox }),
            h(QuestionNavigator, { workspace }),
            h(TurnHistory, { workspace, options: historyOptions }),
            h(AnswerSharePreview, { workspace }),
          ]),
          h("footer", [h(WorkspaceComposer, { workspace })]),
        ]),
      );
  },
}).mount("#root");
