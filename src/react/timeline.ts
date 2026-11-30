import type { ConversationState, Entry } from "../core/index.js";
import type { Display } from "./theme.js";

function visible(e: Entry, mode: Display) {
  switch (e.kind) {
    case "tool":
      return mode.tools !== "hidden";
    case "reasoning":
      return mode.reasoning !== "hidden";
    case "interaction":
      return mode.interactions !== "host";
    case "approval":
      return mode.approvals !== "host";
    case "activity":
      return mode.activities !== "hidden";
    case "artifact":
      return mode.artifacts !== "hidden";
    case "task":
      return mode.tasks !== "hidden";
    case "usage":
      return mode.usage !== "hidden";
    case "delegation":
      return mode.subagents !== "hidden";
    case "diff":
      return mode.diffs !== "hidden";
    case "terminal":
      return mode.terminal !== "hidden";
    case "input":
      return mode.inputReceipts === "summary";
    case "extension":
      return Boolean(e.value.fallback);
    default:
      return true;
  }
}

export function conversationTimeline(
  state: ConversationState,
  mode: Display,
  custom: boolean,
) {
  const entries = [...state.entries.values()].filter(
    (e) =>
      (mode.subagents !== "hidden" ||
        !e.runId ||
        !state.runs.get(e.runId)?.meta.parentRunId ||
        e.kind === "task") &&
      (custom || visible(e, mode)),
  );
  const messages = new Set(
    entries
      .filter((e) => e.kind === "message")
      .map((e) => JSON.stringify([e.runId, e.id])),
  );
  const anchors = new Map<string, Entry[]>();
  const standalone = entries.filter((e) => {
    if (e.kind !== "task" || !e.value.originMessageId) return true;
    const origin = JSON.stringify([
      e.value.originRunId,
      e.value.originMessageId,
    ]);
    const key = messages.has(origin)
      ? origin
      : JSON.stringify([null, e.value.originMessageId]);
    if (!messages.has(key)) return true;
    const group = anchors.get(key) ?? [];
    group.push(e);
    anchors.set(key, group);
    return false;
  });
  return { standalone, anchors };
}
