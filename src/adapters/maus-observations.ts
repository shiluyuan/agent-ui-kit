import type { DraftEvent, Payload } from "../core/types.js";
import { validatedDraft } from "./draft.js";

type Frame = Readonly<Record<string, unknown>>;

/** Optional host-authorized native observations. A thread alias must be unique per bot. */
export interface MausObservations {
  botId: string;
  threadId: string;
  turnId: string;
  publicThreadId: string;
  /** Monotonic source revision, allocated by the host after upstream deduplication. */
  revision: number;
  childAttempt?: number;
  /** Supply only for the corresponding item.updated, with an approved display title. */
  publicToolTitle?: string;
  /** The host binds a native ticket to these authorized UI options and receipts. */
  request?:
    | { kind: "permission"; data: Payload<"approval.requested">; optionId?: string }
    | { kind: "question"; data: Payload<"interaction.requested">; answers?: Payload<"interaction.answered">["answers"] };
}

export function acceptsMausFrame(frame: Frame, gate: MausObservations): boolean {
  const threadOnly = frame.type === "thread.token-usage.updated" || frame.type === "session.started";
  return !!gate.botId && !!gate.threadId && !!gate.turnId && !!gate.publicThreadId &&
    frame.threadId === gate.threadId &&
    (frame.botId === undefined || frame.botId === gate.botId) &&
    (frame.turnId === gate.turnId || (threadOnly && frame.turnId === undefined));
}

function natural(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function counts(data: unknown) {
  if (!data || typeof data !== "object") return;
  const { input, output, cachedInput } = data as Frame;
  if (!natural(input) || !natural(output) ||
      (cachedInput !== undefined && (!natural(cachedInput) || cachedInput > input))) return;
  // OpenMausBot's normalized input count includes cache reads.
  return {
    input: String(input - (cachedInput ?? 0)),
    output: String(output),
    ...(cachedInput !== undefined && { cacheRead: String(cachedInput) }),
  };
}

/** Whitelist fields only. Raw tool inputs, subagent text, errors and local paths never pass through. */
export function projectMausObservation(frame: Frame, runId: string, gate: MausObservations): DraftEvent[] {
  const { revision, request, publicThreadId } = gate;
  const emit = (type: string, data: unknown) => [validatedDraft(runId, type, data)];
  const extension = (kind: string, payload: Frame, entityId = "turn") =>
    emit("extension.published", {
      namespace: "openmausbot.runtime", kind, entityId, revision, payload,
    });
  switch (frame.type) {
    case "turn.completed": {
      const result: DraftEvent[] = [];
      const usage = counts(frame.usage);
      if (usage) result.push(validatedDraft(runId, "usage.observed", {
        observationId: "maus-turn", revision, scope: "run", mode: "snapshot",
        final: true, counts: usage,
      }));
      if (typeof frame.cost === "number" && Number.isFinite(frame.cost) && frame.cost >= 0)
        result.push(...extension("cost", { reportedCost: frame.cost }));
      return result;
    }
    case "thread.token-usage.updated": {
      const usage = counts(frame);
      return usage ? [validatedDraft(null, "usage.observed", {
        observationId: publicThreadId, revision, scope: "session", mode: "cumulative", counts: usage,
      })] : [];
    }
    case "subagent.started":
    case "subagent.updated":
    case "subagent.completed": {
      if (typeof frame.agentId !== "string" || !frame.agentId) return [];
      const done = frame.type === "subagent.completed";
      if (done && frame.status !== "done" && frame.status !== "failed") return [];
      return emit("delegation.observed", {
        nativeChildId: frame.agentId, revision,
        ...(gate.childAttempt !== undefined && { attempt: gate.childAttempt }),
        phase: done ? "ended" : frame.type === "subagent.started" ? "started" : "updated",
        status: done ? (frame.status === "done" ? "succeeded" : "failed") : "running",
      });
    }
    case "request.opened":
    case "request.resolved": {
      if (!request || frame.requestId !== request.data.requestId) return [];
      const requestId = request.data.requestId;
      const approval = request.kind === "permission";
      if (frame.type === "request.opened") {
        if (frame.requestType !== request.kind) return [];
        return emit(approval ? "approval.requested" : "interaction.requested", request.data);
      }
      if (frame.source === "timeout")
        return emit(approval ? "approval.expired" : "interaction.expired", { requestId, reason: "timeout" });
      if (frame.source !== "user" && frame.source !== "auto" &&
          frame.source !== "system" && frame.source !== "peer") return [];
      if (approval) {
        const option = request.data.options.find(o => o.id === request.optionId);
        return option && option.effect === frame.behavior
          ? emit("approval.resolved", { requestId, optionId: option.id })
          : [];
      }
      return frame.behavior === "answer" && request.answers
        ? emit("interaction.answered", { requestId, answers: request.answers })
        : [];
    }
    case "turn.wait_started":
      return extension("wait", {
        waiting: true,
        ...(natural(frame.position) && frame.position > 0 && { position: frame.position }),
      });
    case "turn.wait_ended":
      if (frame.outcome !== "acquired" && frame.outcome !== "gave_up" &&
          frame.outcome !== "parked" && frame.outcome !== "stopped") return [];
      return extension("wait", {
        waiting: false, outcome: frame.outcome,
        ...(natural(frame.waitedMs) && { waitedMs: frame.waitedMs }),
      });
    case "turn.retrying":
      return natural(frame.attempt) && frame.attempt > 0 && natural(frame.delayMs)
        ? extension("retry", { attempt: frame.attempt, delayMs: frame.delayMs })
        : [];
    case "session.started":
      return [validatedDraft(null, "extension.published", {
        namespace: "openmausbot.runtime", kind: "session", entityId: publicThreadId,
        revision, payload: { rebuilt: frame.rebuilt === true },
      })];
    case "context.compacted":
      return extension("context", { compacted: true });
    case "context.summarizing":
      return typeof frame.active === "boolean" ? extension("summarizing", { active: frame.active }) : [];
    case "cap.exhausted":
      return extension("cap", { exhausted: true });
    case "runtime.error":
      return extension("runtime-error", { terminal: frame.terminal === true });
    case "item.updated":
      return frame.itemType === "tool" && typeof frame.itemId === "string" && gate.publicToolTitle
        ? extension("tool-title", { title: gate.publicToolTitle }, frame.itemId)
        : [];
    default:
      return [];
  }
}
