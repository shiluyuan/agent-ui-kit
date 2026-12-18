import { validatedDraft } from "./draft.js";
import type { DraftEvent } from "../core/types.js";

const counters = {
  inputTokens: "input",
  outputTokens: "output",
  cachedInputTokens: "cacheRead",
  cacheWriteInputTokens: "cacheWrite",
  reasoningTokens: "reasoning",
  totalTokens: "total",
} as const;
/** Counts are inclusive. Do not add cache reads or reasoning a second time. */
export function projectAgUiUsage(runId: string, usage: unknown): DraftEvent[] {
  if (usage === undefined) return [];
  if (!Array.isArray(usage)) throw TypeError("Expected AG-UI usage array");
  return usage.flatMap((item, index) => {
    if (!item || typeof item !== "object")
      throw TypeError("Invalid AG-UI usage");
    const counts: Record<string, string> = {};
    for (const [source, key] of Object.entries(counters)) {
      if (item[source] === undefined) continue;
      if (!Number.isSafeInteger(item[source]) || item[source] < 0)
        throw RangeError("Invalid AG-UI token count");
      counts[key] = String(item[source]);
    }
    if (!Object.keys(counts).length) return [];
    return [
      validatedDraft(runId, "usage.observed", {
        observationId: "ag-ui:usage:" + index,
        revision: 1,
        scope: "run",
        mode: "snapshot",
        counts,
        final: true,
        ...(item.model?.trim() ? { model: item.model } : {}),
        ...(item.provider?.trim() ? { provider: item.provider } : {}),
      }),
    ];
  });
}
