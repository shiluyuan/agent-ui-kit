import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { createAccountInbox, pendingEntries, replayEvents } from "@shiluyuan/agent-ui-kit/core";

const scope = { accountId: "a", authEpoch: "session-a" };
const inbox = createAccountInbox(scope, {
  resolveApproval: intent => window.receiveIntent(intent),
  answer: intent => window.receiveIntent(intent),
});

// Deliberately reuse every native identifier and timestamp in both sessions.
function requests({ sessionId, requestVersion = 1, executionEpoch = "1" }) {
  const events = [
    ["approval.requested", { requestId: "a", title: "Export " + sessionId, options: [
      { id: "yes", label: "Allow " + sessionId, effect: "allow", scope: "once" },
    ] }],
    ["interaction.requested", { requestId: "q", title: "Feedback " + sessionId, questions: [
      { id: "note", kind: "text", prompt: "Note " + sessionId, required: true },
    ] }],
  ].map(([type, data], index) => ({
    version: 1, id: String(index + 1), sequence: index + 1, sessionId,
    runId: "run", type, data, createdAt: "2026-01-01T00:00:00Z",
  }));
  return pendingEntries(replayEvents(sessionId, events)).map(entry => ({
    origin: "ark", sessionId, executionEpoch, requestVersion, entry,
    capabilities: { resolveApproval: true, answer: true },
  }));
}

window.replaceInbox = (revision, sessions) => inbox.replace({
  ...scope, version: 1, complete: true, revision, requests: sessions.flatMap(requests),
});
window.signOut = () => inbox.dispose();
const host = document.querySelector("main");
const props = { inbox, receiptTimeoutMs: 5_000 };
if (location.search === "?vue") {
  const revision = ref(0);
  window.remount = () => { revision.value++; };
  createApp({
    render: () => h(V.AgentUI, {}, () => h(V.AccountInbox, { ...props, key: revision.value })),
  }).mount(host);
} else {
  const root = createRoot(host);
  let revision = 0;
  window.remount = () => root.render(<R.AgentUI><R.AccountInbox key={++revision} {...props} /></R.AgentUI>);
  window.remount();
}
