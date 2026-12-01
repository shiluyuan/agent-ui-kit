// A consumer chooses and composes these three public components.
import { createApp, h, ref } from "vue";
import {
  AgentUI,
  ReasoningCard,
  ToolCallCard,
  ArtifactCard,
  useConversation,
} from "@shiluyuan/agent-ui-kit/vue";
import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";
import "../../dist/styles.css";
const sessionId = "cards";
const source = httpEventSource({
  initialSnapshot: true,
  snapshot: () => "/snapshot",
  page: (c) => "/page?after=" + (c ?? "0"),
  stream: (c) => "/stream?after=" + c,
});
createApp({
  setup() {
    const live = useConversation({ source, sessionId }),
      selected = ref(""),
      custom = ref(false),
      hidden = ref(false);
    async function openArtifact({ sessionId, artifactId, version }) {
      const q = new URLSearchParams({
        sessionId,
        artifactId,
        version: String(version),
      });
      const url = "/preview?" + q;
      const response = await fetch("/authorize?" + q);
      if (!response.ok) throw Error("Cannot open artifact");
      selected.value = url;
    }
    return () =>
      h(
        AgentUI,
        {
          "data-connection": live.value.connection,
          tokens: { fontSizeBody: 15 },
          display: {
            reasoning: hidden.value ? "hidden" : "expanded",
            tools: "detailed",
          },
          labels: { summary: "执行摘要", artifact: "查看产物" },
        },
        () => [
          h(
            "button",
            { onClick: () => (custom.value = !custom.value) },
            "Toggle custom output",
          ),
          h(
            "button",
            { onClick: () => (hidden.value = !hidden.value) },
            "Toggle summary",
          ),
          ...[...live.value.state.entries.values()].map((entry) => {
            const props = { entry, key: entry.key };
            if (entry.kind === "reasoning") return h(ReasoningCard, props);
            if (entry.kind === "tool")
              return h(
                ToolCallCard,
                props,
                custom.value
                  ? {
                      output: ({ entry }) =>
                        h("output", JSON.stringify(entry.output)),
                    }
                  : undefined,
              );
            if (entry.kind === "artifact")
              return h(ArtifactCard, { ...props, sessionId, openArtifact });
            return null;
          }),
          selected.value
            ? h("iframe", { title: "Artifact workspace", src: selected.value })
            : null,
        ],
      );
  },
}).mount("main");
