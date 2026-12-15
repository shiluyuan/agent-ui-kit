import {
  applyEvents, applyHistoryEvents, replayEvents, restoreHistoryPage,
} from "@shiluyuan/agent-ui-kit/core";
import { mountHistory } from "./support/history-ui.jsx";

const sessionId = "mixed", runId = "history";
const paged = new URLSearchParams(location.search).has("paged");
async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error("History request failed");
  return response.text();
}
async function start() {
  const begin = performance.now();
  const raw = await read(paged ? "/window" : "/events");
  const received = performance.now();
  const input = JSON.parse(raw);
  const parsed = performance.now();
  let view = paged ? restoreHistoryPage(sessionId, input) : undefined;
  const initial = paged ? view.state : replayEvents(sessionId, input);
  const reduced = performance.now();
  window.phases = {
    readMs: received - begin, parseMs: parsed - received,
    restoreMs: reduced - parsed, readyAt: reduced,
  };
  let sequence = initial.sequence;
  mountHistory(initial, set => {
    function apply(type, data) {
      const row = {
        version: 1, sessionId, runId, type, data,
        id: String(++sequence), sequence, createdAt: "2026-01-01T00:00:00Z",
      };
      if (paged) {
        view = applyHistoryEvents(view, { after: row.sequence - 1, events: [row] });
        set(() => view.state);
      } else set(prev => applyEvents(prev, [row]));
    }
    window.stream = text => apply("message.delta", {
      role: "assistant", messageId: "stream", text,
    });
    window.resolveOld = () => apply("approval.resolved", { requestId: "old", optionId: "yes" });
    if (paged) window.navigate = async where => {
      const query = where === "earlier"
        ? { before: JSON.stringify(view.earlier) }
        : where === "jump" ? { key: JSON.stringify(["message", runId, "m3"]) } : {};
      const raw = await read("/window?" + new URLSearchParams(query));
      view = restoreHistoryPage(sessionId, JSON.parse(raw), view.state.sequence);
      set(() => view.state);
    };
  }, 50);
}
start();
