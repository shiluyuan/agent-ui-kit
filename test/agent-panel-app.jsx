import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";

const sessionId = "a";
window.log = { subscriptions: 0, closed: 0, sent: [] };
const message = (sequence, text) => ({
  version: 1, id: String(sequence), sequence, sessionId, runId: null,
  createdAt: "2026-01-01T00:00:00Z", type: "message.completed",
  data: { messageId: String(sequence), role: "assistant", text },
});
const source = {
  readPage: async () => ({ events: [message(1, "Line " + "W".repeat(1500))], nextCursor: "1" }),
  subscribe(after, onBatch) {
    window.log.subscriptions++;
    window.publish = () => onBatch({ events: [message(2, "Update while collapsed")], nextCursor: "2" });
    return () => window.log.closed++;
  },
};
const composer = {
  sessionId, capabilities: { send: true },
  actions: { send: async ({ text, sessionId }) => window.log.sent.push({ text, sessionId }) },
};
const initial = {
  mode: "side", sideWidth: 400, minSideWidth: 300, maxSideWidth: 620,
  title: "Review " + "X".repeat(200),
};
function options(state, update) {
  const change = (fields) => { if (!window.freezePanel) update({ ...state, ...fields }); };
  window.hostChange = change;
  return {
    ...state,
    onModeChange: mode => change({ mode }),
    onSideWidthChange: sideWidth => change({ sideWidth }),
    onCollapsedChange: collapsed => change({ collapsed }),
  };
}
const other = { mode: "side", sideWidth: 350, title: "Other" };
const root = document.querySelector("main");
if (location.search === "?react") {
  function Chat() {
    const { state } = R.useConversation({ sessionId, source });
    return <><R.Conversation state={state} /><R.Composer {...composer} /></>;
  }
  function Host() {
    const [state, set] = useState(initial);
    return <>
      <R.AgentUI>
        <div className="workspace" tabIndex={0}>Host</div>
        <R.AgentPanel {...options(state, set)}><Chat /></R.AgentPanel>
      </R.AgentUI>
      <R.AgentUI>
        <R.AgentPanel {...other}><R.Composer sessionId="b" initialText="Other draft" /></R.AgentPanel>
      </R.AgentUI>
    </>;
  }
  createRoot(root).render(<Host />);
} else {
  const Chat = {
    setup() {
      const live = V.useConversation({ sessionId, source });
      const timeline = V.useTimeline(() => live.value.state);
      return () => [
        h("section", { class: "auk-conversation" }, timeline.value.rows.map(({ key, entry }) =>
          h(V.Message, { key, entry }))),
        h(V.Composer, composer),
      ];
    },
  };
  createApp({
    setup() {
      const state = ref(initial);
      return () => [
        h(V.AgentUI, null, () => [
          h("div", { class: "workspace", tabindex: 0 }, "Host"),
          h(V.AgentPanel, options(state.value, next => { state.value = next; }), () => h(Chat)),
        ]),
        h(V.AgentUI, null, () =>
          h(V.AgentPanel, other, () => h(V.Composer, { sessionId: "b", initialText: "Other draft" }))),
      ];
    },
  }).mount(root);
}
