import {
  parseAgentEvent,
  type DraftEvent,
  type EventType,
} from "../core/index.js";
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
export function validatedDraft(
  runId: string | null,
  type: string,
  data: unknown,
): DraftEvent {
  const e = parseAgentEvent({
    version: 1,
    id: "draft",
    sequence: 1,
    sessionId: "draft",
    runId,
    createdAt: "2000-01-01T00:00:00Z",
    type,
    data,
  });
  return { type: e.type, data: e.data, runId: e.runId } as DraftEvent;
}
/** Call on trusted, authorized runtime facts inside the host projection transaction. */
export function projectKernelEvent(fact: KernelFact): DraftEvent[] {
  if (
    fact.eventVersion !== 1 ||
    (fact.scope === "run") !== (fact.runId !== null)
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
  if (direct.has(fact.type as EventType))
    return [validatedDraft(fact.runId, fact.type, fact.data)];
  if (
    fact.type === "diagnostic" &&
    fact.runId &&
    fact.data.severity === "error"
  ) {
    const code = String(fact.data.code);
    if (
      [
        "claude.authentication_failed",
        "claude.billing_error",
        "claude.rate_limit",
        "claude.server_error",
        "claude.invalid_request",
      ].includes(code)
    )
      return [validatedDraft(fact.runId, "run.diagnostic", { code })];
  }
  if (fact.type === "run.closed") {
    const { outcome, reason, cleanup } = fact.data;
    if (
      !["confirmed", "unconfirmed"].includes(String(cleanup)) ||
      (cleanup === "unconfirmed" && outcome !== "interrupted")
    )
      throw new Error("Invalid kernel cleanup/result");
    return [
      validatedDraft(fact.runId, "run.status", {
        status: outcome,
        ...(reason === "execution deadline exceeded"
          ? { code: "runtime.deadline" }
          : reason === "host acknowledgement window timed out"
            ? { code: "runtime.ack_timeout" }
            : {}),
      }),
    ];
  }
  return [];
}
