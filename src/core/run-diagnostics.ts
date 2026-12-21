import type { ConversationState } from "./types.js";

/** Measure on the host. Never infer execution time from replay timestamps. */
export interface AgentTimings {
  modelMs?: readonly number[];
  userWaitMs?: number;
  toolMs?: number;
}
function duration(ms?: number) {
  return ms !== undefined &&
    Number.isFinite(ms) &&
    ms >= 0 &&
    ms <= Number.MAX_SAFE_INTEGER
    ? Math.round(ms)
    : null;
}
function tokens(value?: string | null) {
  return typeof value === "string" && /^\d{1,32}$/.test(value) ? value : null;
}
/** Pass a validated projection. Do not copy any arbitrary payload or identifier. */
export function agentDiagnostics(
  state: ConversationState,
  timings: AgentTimings = {},
) {
  const tools = {
    pending: 0,
    succeeded: 0,
    failed: 0,
    denied: 0,
    cancelled: 0,
    unknown: 0,
  };
  const usage = [];
  for (const item of state.entries.values()) {
    if (item.kind === "tool") {
      switch (item.status) {
        case "succeeded":
        case "failed":
        case "denied":
        case "cancelled":
        case "unknown":
          tools[item.status]++;
          break;
        default:
          tools.pending++;
      }
    }
    if (item.kind === "usage") {
      const { counts, scope, mode, final } = item.value;
      // Observations may overlap. Never sum snapshots as deltas.
      usage.push({
        scope,
        mode,
        final: final === true,
        input: tokens(counts.input),
        output: tokens(counts.output),
        total: tokens(counts.total),
      });
    }
  }
  return {
    schema: 1,
    sequence: state.sequence,
    runs: state.runs.size,
    tools,
    usage,
    timings: {
      modelMs: (timings.modelMs ?? []).map(duration),
      userWaitMs: duration(timings.userWaitMs),
      toolMs: duration(timings.toolMs),
    },
  };
}
