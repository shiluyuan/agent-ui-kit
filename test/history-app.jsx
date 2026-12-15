import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, withDirectives, shallowRef } from "vue";
import { createConversation, applyEvents } from "@shiluyuan/agent-ui-kit/core";
import { projectArk } from "@shiluyuan/agent-ui-kit/adapters/ark";
import { projectLoomTool } from "@shiluyuan/agent-ui-kit/adapters/loom";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
import "@shiluyuan/agent-ui-kit/styles.css";

const events = [], runId = "history", sessionId = "mixed";
let seq = 0;
function event(draft) {
  return { version: 1, id: String(++seq), sequence: seq, sessionId, createdAt: "2026-01-01T00:00:00Z", ...draft };
}
function message(i) {
  return projectArk("message.committed", { message: { id: "m"+i, role: "assistant", content: "Note "+i } },
    { runId, sourceSequence: seq+1 })[0];
}
events.push(event({ runId, type: "run.started", data: {} }));
events.push(event({ runId, type: "approval.requested", data: {
  requestId: "old", title: "Archive notes?", options: [{ id: "yes", label: "Archive", effect: "allow", scope: "once" }],
} }));
const scenario = new URLSearchParams(location.search).get("bench");
const count = scenario === "100000" ? 100000 : scenario === "10000" ? 10000 : 2000;
for (let i = 1; i < count; i++) {
  if (scenario && i % 8 === 0) {
    events.push(event({runId,type:"artifact.saved",data:{artifactId:"a"+i, version:1,title:"Report "+i,mediaType:"text/plain"}}));
    continue;
  }
  if (scenario && i % 8 === 1) {
    events.push(event({runId,type:"message.completed",data:{messageId:"m"+i,role:"assistant",text:"```js\nconst report = "+i+";\n```"}}));
    continue;
  }
  const draft = i % 2 ? message(i) : projectLoomTool("tool.completed",
    { toolCallId: "t"+i, name: "Read "+i, status: "completed" }, { runId, publicOutput: "Ready" })[0];
  events.push(event(draft));
}
const initial = applyEvents(createConversation(sessionId), events);
function actions(update) {
  window.append = () => update(event(message(seq)));
  window.resolveOld = () => update(event({ runId, type: "approval.resolved", data: { requestId: "old", optionId: "yes" } }));
  window.stream = text => update(event({ runId, type: "message.delta", data: { messageId: "stream", role: "assistant", text } }));
}
const root = document.querySelector("main");
if (location.search.includes("pane")) {
  Object.assign(root.style, { maxHeight: "460px", overflowY: "auto" });
}
document.documentElement.style.overflowAnchor = "none"; // Also exercise hosts that disable native anchoring.
if (location.search.includes("vue")) {
  const app = { setup() {
    const state = shallowRef(initial);
    actions(e => { state.value = applyEvents(state.value, [e]); });
    const { timeline, showEarlier } = V.usePagedTimeline(state, 50);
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
    actions(e => set(prev => applyEvents(prev, [e])));
    return <R.AgentUI labels={{ earlier: "Earlier" }}><R.Conversation state={state} pageSize={50}
      actions={{ resolveApproval: window.resolveOld }} capabilities={{ resolveApproval: true }}/></R.AgentUI>;
  }
  createRoot(root).render(<App/>);
}
