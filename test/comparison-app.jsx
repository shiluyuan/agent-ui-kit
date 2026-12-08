import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h } from "vue";
import {
  httpEventSource,
  readArtifactComparison,
} from "@shiluyuan/agent-ui-kit/core";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
const source = httpEventSource({
  initialSnapshot: true,
  snapshot: () => "/snapshot",
  page: (c) => "/page?after=" + (c ?? 0),
  stream: (c) => "/stream?after=" + c,
});
const sessionId = "loom",
  mode = new URL(location.href).searchParams.get("view");
async function openArtifact(req) {
  const response = await fetch("/preview?" + new URLSearchParams(req));
  if (!response.ok) throw new Error("Preview unavailable");
  document.querySelector("output").textContent = await response.text();
}
if (mode === "vue") {
  createApp({
    setup() {
      const live = V.useConversation({ sessionId, source });
      return () =>
        h(V.AgentUI, { preset: "detailed" }, () =>
          [...live.value.state.entries.values()].map((entry) =>
            readArtifactComparison(entry)
              ? h(V.ArtifactComparisonCard, {
                  key: entry.key,
                  entry,
                  sessionId,
                  openArtifact,
                  compact: true,
                })
              : entry.kind === "message"
                ? h(V.Message, { entry, key: entry.key }, () =>
                    h(Markdown, { text: entry.text }),
                  )
                : entry.kind === "task"
                  ? h("section", { class: "auk-card", key: entry.key }, [
                      h("strong", entry.value.title),
                      " ",
                      h(
                        "small",
                        { "data-status": entry.value.status },
                        entry.value.status,
                      ),
                    ])
                  : entry.kind === "usage"
                    ? h(V.UsageCard, { entry, key: entry.key })
                    : null,
          ),
        );
    },
  }).mount("main");
} else {
  function Chat() {
    const live = R.useConversation({ sessionId, source });
    return (
      <R.AgentUI preset="detailed">
        <R.Conversation
          state={live.state}
          renderEntry={
            mode === "fallback"
              ? undefined
              : (entry) =>
                  readArtifactComparison(entry) ? (
                    <R.ArtifactComparisonCard
                      entry={entry}
                      sessionId={sessionId}
                      openArtifact={openArtifact}
                    />
                  ) : undefined
          }
        />
      </R.AgentUI>
    );
  }
  createRoot(document.querySelector("main")).render(<Chat />);
}
document.body.appendChild(document.createElement("output"));
