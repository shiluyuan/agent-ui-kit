import type { PresentationOptions } from "./presentation.js";
import { isClosed, type ConversationState } from "./types.js";

export type FlowPhase =
  | "idle"
  | "active"
  | "waiting"
  | "paused"
  | "failed"
  | "finished";
export type FlowViews = { default: PresentationOptions } & Partial<
  Record<FlowPhase, PresentationOptions>
>;

function phaseOf(state: ConversationState, runId?: string): FlowPhase {
  const runs =
    runId === undefined ? state.runs.values() : [state.runs.get(runId)];
  let active = false;
  let latest: FlowPhase = "idle";
  for (const run of runs) {
    if (!run) continue;
    if (run.status === "waiting_approval" || run.status === "waiting_input")
      return "waiting";
    if (!isClosed(run.status)) active = true;
    else if (
      run.status === "failed" ||
      run.status === "interrupted" ||
      run.error
    )
      latest = "failed";
    else if (run.status === "paused") latest = "paused";
    else latest = "finished";
  }
  for (const entry of state.entries.values()) {
    if (runId !== undefined && entry.runId !== runId) continue;
    if (
      (entry.kind === "approval" || entry.kind === "interaction") &&
      entry.status === "pending"
    )
      return "waiting";
  }
  return active ? "active" : latest;
}

/** Choose presentation from replayable state. The underlying event subscription is shared. */
export function selectFlowPresentation(
  state: ConversationState,
  views: FlowViews,
  runId?: string,
) {
  const phase = phaseOf(state, runId);
  const override = views[phase];
  const presentation: PresentationOptions = {
    preset: override?.preset ?? views.default.preset,
    display: { ...views.default.display, ...override?.display },
  };
  return { phase, presentation };
}
