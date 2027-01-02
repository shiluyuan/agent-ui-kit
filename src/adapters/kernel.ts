import type { DraftEvent, EventType } from "../core/index.js";
import { diagnosticKeys } from "../core/run-messages.js";
import { validatedDraft } from "./draft.js";

export { validatedDraft } from "./draft.js";

export interface KernelFact {
  eventVersion: 1;
  executionId: string;
  epoch: string;
  runtimeSequence: string;
  sessionId: string;
  scope: "run" | "session";
  runId: string | null;
  type: string;
  data: Record<string, unknown>;
}
const direct = new Set<EventType>([
  "diff.updated",
  "terminal.output",
  "run.options",
  "input.receipt",
  "prompt.injection",
  "delegation.observed",
  "message.delta",
  "message.completed",
  "reasoning.delta",
  "reasoning.completed",
  "tool.input.delta",
  "tool.input.ready",
  "tool.started",
  "tool.progress",
  "tool.completed",
  "approval.requested",
  "approval.resolved",
  "approval.expired",
  "interaction.requested",
  "interaction.answered",
  "interaction.expired",
  "activity.snapshot",
  "activity.delta",
  "usage.observed",
]);
const terminationCodes = new Map<unknown, string>([
  ["execution deadline exceeded", "runtime.deadline"],
  ["host acknowledgement window timed out", "runtime.ack_timeout"],
  [
    "host acknowledgement timed out: runtime.process_bound",
    "runtime.process_ack_timeout",
  ],
  [
    "host acknowledgement timed out: runtime.session_bound",
    "runtime.session_ack_timeout",
  ],
]);

/** Call on trusted, authorized runtime facts inside the host projection transaction. */
export function projectKernelEvent(fact: KernelFact): DraftEvent[] {
  if (
    fact.eventVersion !== 1 ||
    (fact.scope !== "run" && fact.scope !== "session") ||
    (fact.scope === "run" ? typeof fact.runId !== "string" || !fact.runId.trim() : fact.runId !== null)
  )
    throw new Error("Invalid kernel envelope");
  if (
    (fact.type === "interaction.expired" || fact.type === "approval.expired") &&
    fact.data.reason === "native request withdrawn"
  )
    return [
      validatedDraft(fact.runId, fact.type, {
        ...fact.data,
        reason: "dismissed",
      }),
    ];
  if (fact.type === "capabilities.updated" && fact.runId)
    return [validatedDraft(fact.runId, "run.capabilities", fact.data)];
  // A private or unmarked reasoning frame is not part of the UI stream.
  // Discard it without interrupting later public answers from the same run.
  if (
    (fact.type === "reasoning.delta" || fact.type === "reasoning.completed") &&
    fact.data.visibility !== "public-summary"
  )
    return [];
  if (direct.has(fact.type as EventType))
    return [validatedDraft(fact.runId, fact.type, fact.data)];
  if (fact.type === "diagnostic" && fact.runId) {
    const { code, severity } = fact.data;
    // Intermediate API errors are not an execution outcome. The SDK's
    // explicit final limit signal is a warning, followed by run.closed.
    if (
      typeof code === "string" && diagnosticKeys.has(code) &&
      ((severity === "error" && code.startsWith("claude.")) ||
        ((severity === "warning" || severity === "error") &&
          code.startsWith("answer.incomplete.")))
    )
      return [validatedDraft(fact.runId, "run.diagnostic", { code })];
  }
  if (fact.type === "run.closed") {
    const { outcome, reason, cleanup, admission } = fact.data;
    if (
      typeof outcome !== "string" ||
      !["succeeded", "failed", "cancelled", "interrupted"].includes(outcome) ||
      (cleanup !== "confirmed" && cleanup !== "unconfirmed") ||
      (cleanup === "unconfirmed" && outcome !== "interrupted")
    )
      throw new Error("Invalid kernel cleanup/result");
    let code = terminationCodes.get(reason);
    if (admission && typeof admission === "object" &&
        (outcome === "failed" || outcome === "interrupted")) {
      const { reason, waitMs } = admission as Record<string, unknown>;
      if ((reason === "timeout" || reason === "overflow" || reason === "draining") &&
          typeof waitMs === "number" && Number.isSafeInteger(waitMs) && waitMs >= 0)
        code = "runtime.admission." + reason;
    }
    return [
      validatedDraft(fact.runId, "run.status", {
        status: outcome,
        ...(code ? { code } : {}),
      }),
    ];
  }
  return [];
}

export { createKernelFactMiddleware } from "./runtime/kernel-fact.js";
export type {
  KernelFactMiddleware,
  KernelFactMiddlewareOptions,
  KernelFactMetrics,
  KernelFactScope,
} from "./runtime/kernel-fact.js";

export * from "./acp-recovery.js";
