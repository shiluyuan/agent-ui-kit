import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, withDirectives, shallowRef } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
import "@shiluyuan/agent-ui-kit/styles.css";

export function mountHistory(initial, attach, pageSize = 50) {
  const { sessionId } = initial;
  const root = document.querySelector("main");
  if (location.search.includes("pane")) {
    Object.assign(root.style, { maxHeight: "460px", overflowY: "auto" });
  }
  document.documentElement.style.overflowAnchor = "none"; // Also exercise hosts that disable native anchoring.
  if (location.search.includes("vue")) {
    const app = { setup() {
      const state = shallowRef(initial);
      attach(update => { state.value = update(state.value); });
      const { timeline, showEarlier } = V.usePagedTimeline(state, pageSize);
      return () => withDirectives(h("section", { class: "auk-conversation" }, [
        timeline.value.hasEarlier && h("button", { onClick: showEarlier }, "Earlier"),
        ...timeline.value.rows.map(({ key, entry }) => {
          if (entry.kind === "message") return h(V.Message, { key, entry }, () => h(Markdown, { text: entry.text }));
          if (entry.kind === "artifact") return h(V.ArtifactCard, { key, entry, sessionId });
          if (entry.kind === "tool") return h(V.ToolCallCard, { key, entry });
          return h(V.ApprovalCard, { key, entry, sessionId, resolveApproval: window.resolveOld });
        }),
      ]), [[V.vTimelineAnchor, sessionId]]);
    }};
    createApp({ render: () => h(V.AgentUI, {}, () => h(app)) }).mount(root);
  } else {
    function App() {
      const [state, set] = useState(initial);
      attach(set);
      return <R.AgentUI labels={{ earlier: "Earlier" }}><R.Conversation state={state} pageSize={pageSize}
        actions={{ resolveApproval: window.resolveOld }} capabilities={{ resolveApproval: true }}/></R.AgentUI>;
    }
    createRoot(root).render(<App/>);
  }
}
