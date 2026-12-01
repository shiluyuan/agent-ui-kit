import { createApp, h } from "vue";
import {
  AgentUI,
  ApprovalCard,
  useConversation,
} from "@shiluyuan/agent-ui-kit/vue";
import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
const sessionId = "group";
const source = httpEventSource({
  initialSnapshot: true,
  page: (c) => "/page?after=" + (c ?? 0),
  snapshot: () => "/snapshot",
  stream: (c) => "/stream?after=" + c,
});
async function resolveApproval(intent) {
  const response = await fetch("/decision", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(intent),
  });
  if (!response.ok) throw Error("Decision was not accepted");
}
createApp({
  setup() {
    const live = useConversation({ sessionId, source });
    return () =>
      h(
        AgentUI,
        {
          theme: "light",
          tokens: { fontSizeBody: 16, accentColor: "#24517d" },
        },
        () =>
          [...live.value.state.runs.values()].map((run) =>
            h("section", { key: run.id, "aria-label": run.id }, [
              h("h2", run.meta.label ?? run.id),
              h("output", run.status),
              ...[...live.value.state.entries.values()]
                .filter((e) => e.runId === run.id)
                .map((e) => {
                  if (e.kind === "approval")
                    return h(ApprovalCard, {
                      key: e.key,
                      entry: e,
                      sessionId,
                      resolveApproval,
                    });
                  if (e.kind === "message")
                    return h("p", { key: e.key }, e.text);
                  if (e.kind === "diff")
                    return h("pre", { key: e.key }, e.value.patch);
                  return null;
                }),
            ]),
          ),
      );
  },
}).mount(document.querySelector("main"));
