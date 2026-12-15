import { createConversation, applyEvents } from "@shiluyuan/agent-ui-kit/core";
import { historyFixture, sessionId, runId } from "./support/history-fixture.mjs";
import { mountHistory } from "./support/history-ui.jsx";

const scenario = new URLSearchParams(location.search).get("bench");
const count = scenario === "100000" ? 100000 : scenario === "10000" ? 10000 : 2000;
const { events, event, nextMessage } = historyFixture(count, scenario);
const initial = applyEvents(createConversation(sessionId), events);
mountHistory(initial, set => {
  const update = e => set(state => applyEvents(state, [e]));
  window.append = () => update(nextMessage());
  window.resolveOld = () => update(event({ runId, type: "approval.resolved", data: { requestId: "old", optionId: "yes" } }));
  window.stream = text => update(event({ runId, type: "message.delta", data: { messageId: "stream", role: "assistant", text } }));
});
