import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, shallowRef } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";

const receiptTimeoutMs = 5_000;
const actions = { answer: submit, resolveApproval: submit };
let inFlight = 0;
async function submit(intent) {
  inFlight++;
  try {
    await window.receiveIntent(intent);
  } finally {
    inFlight--;
  }
}
window.allDelivered = () => inFlight === 0;
function requests(sessionId, runId, closed) {
  const events = [
    ["approval.requested", { requestId: "a", title: "Export", options: [
      { id: "yes", label: "Allow", effect: "allow", scope: "once" },
    ] }],
    ["interaction.requested", { requestId: "q", title: "Export notes", questions: [
      { id: "note", kind: "text", prompt: "Note", required: true },
    ] }],
  ];
  if (closed) events.push(
    ["approval.resolved", { requestId: "a", optionId: "yes" }],
    ["interaction.answered", { requestId: "q", answers: { note: "Confirmed" } }],
  );
  const state = replayEvents(sessionId, events.map(([type, data], index) => ({
    version: 1, id: String(index + 1), sequence: index + 1, sessionId, runId, type, data,
    createdAt: "2026-01-01T00:00:00Z",
  })));
  const [approval, question] = state.entries.values();
  return { sessionId, approval, question };
}

const container = document.querySelector("main");
if (location.search === "?vue") {
  const current = shallowRef();
  createApp({
    setup: () => () => {
      if (!current.value) return null;
      const { sessionId, approval, question } = current.value;
      return h(V.AgentUI, {}, () => [
        h(V.ApprovalCard, { sessionId, entry: approval, resolveApproval: submit, receiptTimeoutMs }),
        h(V.InteractionCard, { sessionId, entry: question, answer: submit, receiptTimeoutMs }),
      ]);
    },
  }).mount(container);
  window.showCards = (...args) => { current.value = requests(...args); };
} else {
  const root = createRoot(container);
  window.drafts = [];
  window.showDraft = (sessionId, initialText) => root.render(<R.AgentUI>
    <R.Composer sessionId={sessionId} initialText={initialText}
      onDraftChange={draft => window.drafts.push(draft)}
      actions={{ send: submit }} capabilities={{ send: true }} />
  </R.AgentUI>);
  window.showCards = (...args) => {
    const { sessionId, approval, question } = requests(...args);
    const controls = { sessionId, actions, receiptTimeoutMs, capabilities: { resolveApproval: true, answer: true } };
    root.render(<R.AgentUI>
      <R.Approval {...controls} entry={approval} />
      <R.Interaction {...controls} entry={question} />
    </R.AgentUI>);
  };
}
