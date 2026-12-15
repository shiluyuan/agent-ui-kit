import { identity } from "../core/entry-reducer.js";
import { assertFullHistory } from "../core/history-window.js";
import {
  isClosed,
  ProtocolError,
  ResyncRequired,
  type ConversationState,
  type DraftEvent,
  type Payload,
} from "../core/types.js";
import { canonical } from "../core/validation.js";
import { validatedDraft } from "./draft.js";

export interface TowerCursor {
  epoch: string;
  seq: number;
}

export interface TowerContext {
  sessionId: string;
  /** Tower's agent_event has no turn ID. The authorized host supplies the owner. */
  runId: string;
  state: ConversationState;
  /** Last committed native session cursor. Omit for the in-process Bus. */
  after?: TowerCursor;
  /** Explicitly reviewed replacements for this frame only. */
  publicInput?: unknown;
  publicOutput?: unknown;
  publicSummary?: string;
  publicTerminalDelta?: string;
  publicDiff?: Omit<Payload<"diff.updated">, "callId">;
  publicApprovalTitle?: string;
  /** Only offer "always" when the host has established its real scope. */
  alwaysScope?: "session" | "persistent";
}

type Fields = Readonly<Record<string, unknown>>;

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

function cursor(value: unknown): TowerCursor {
  const { epoch, seq } = fields(value);
  if (
    typeof epoch !== "string" ||
    !epoch.trim() ||
    typeof seq !== "number" ||
    !Number.isSafeInteger(seq) ||
    seq < 0
  )
    throw new ResyncRequired("Invalid Tower cursor");
  return { epoch, seq };
}

// SessionReplay replays missing agent_event frames BEFORE the session_sync marker.
// Even an event with no public output advances the native cursor in the host transaction.
function acceptFrame(frame: Fields, after?: TowerCursor) {
  const sync = frame.t === "session_sync";
  if (sync && frame.historyRequired !== false)
    throw new ResyncRequired("Tower requires native history");
  if (!sync && frame.cursor === undefined && !after) return true;
  const next = cursor(frame.cursor);
  if (
    !after ||
    next.epoch !== cursor(after).epoch ||
    next.seq > after.seq + (sync ? 0 : 1) ||
    (!sync && next.seq === 0)
  )
    throw new ResyncRequired("Discontinuous Tower stream");
  return !sync && next.seq > after.seq;
}

// Tower has no message IDs. Each run owns a contiguous series of text blocks.
// Binary search avoids scanning a whole conversation on every token, including
// the first token after restoring a checkpoint.
function textBlock({ state, runId }: TowerContext) {
  const key = (n: number) => identity("message", runId, "tower:text:" + n);
  let last = 0,
    next = state.entries.size + 1;
  while (next - last > 1) {
    const mid = Math.floor((last + next) / 2);
    if (state.entries.has(key(mid))) last = mid;
    else next = mid;
  }
  const entry = last ? state.entries.get(key(last)) : undefined;
  const open = entry?.kind === "message" && entry.status === "streaming" ? entry : undefined;
  return { open, messageId: open?.id ?? "tower:text:" + next };
}

const counters = {
  input: "inputTokens",
  output: "outputTokens",
  cacheRead: "cacheReadTokens",
  cacheWrite: "cacheCreateTokens",
  reasoning: "thinkingTokens",
  contextUsed: "contextUsedTokens",
  contextLimit: "contextWindow",
} as const;

function usage(event: Fields, { state, runId }: TowerContext): DraftEvent[] {
  const observationId = "tower:usage";
  const existing = state.entries.get(identity("usage", runId, observationId));
  const prior = existing?.kind === "usage" ? existing.value : undefined;
  const counts: Record<string, string | null> = { ...prior?.counts };
  const reset = event.t === "context_reset";
  for (const [key, field] of Object.entries(counters)) {
    if (reset) {
      if (key !== "contextLimit") counts[key] = "0";
      continue;
    }
    const n = event[field];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
      throw new ProtocolError("Invalid Tower token count");
    // Tower mergeUsage treats zero as missing until an explicit compaction.
    if (n || counts[key] === undefined) counts[key] = String(n);
  }
  if (!Object.keys(counts).length || (prior && canonical(counts) === canonical(prior.counts)))
    return [];
  return [
    validatedDraft(runId, "usage.observed", {
      observationId,
      revision: (prior?.revision ?? 0) + 1,
      scope: "run",
      mode: "snapshot",
      counts,
    }),
  ];
}

/** Project one authorized Tower WsServerMsg. Persist the native cursor alongside the drafts.
 * The host owns the run boundary, outcomes, native history and permission decisions. */
export function projectTowerEvent(frame: unknown, context: TowerContext): DraftEvent[] {
  const msg = fields(frame);
  const { sessionId, runId, state } = context;
  if (
    msg.sessionId !== sessionId ||
    state.sessionId !== sessionId ||
    (msg.t !== "agent_event" && msg.t !== "session_sync")
  )
    return [];
  assertFullHistory(state);
  if (!acceptFrame(msg, context.after)) return [];
  const e = fields(msg.event);
  const emit = (type: string, data: unknown) => validatedDraft(runId, type, data);
  const seal = () => {
    const { open: text } = textBlock(context);
    return text
      ? [
          emit("message.completed", {
            messageId: text.id,
            text: text.text,
            role: "assistant",
          }),
        ]
      : [];
  };
  const tool =
    typeof e.id === "string" ? state.entries.get(identity("tool", runId, e.id)) : undefined;
  const closed = isClosed(state.runs.get(runId)?.status);
  switch (e.t) {
    case "text_delta":
    case "text": {
      if (closed) throw new ProtocolError("Tower text after run closure");
      if (typeof e.delta !== "string") throw new ProtocolError("Invalid Tower text");
      const { messageId } = textBlock(context);
      return [
        emit(e.t === "text" ? "message.completed" : "message.delta", {
          messageId,
          role: "assistant",
          text: e.delta,
        }),
      ];
    }
    case "thinking_delta":
    case "thinking": {
      // Tower's union does not distinguish a public summary from private reasoning.
      const drafts = seal();
      if (e.t === "thinking" && context.publicSummary) {
        if (closed) throw new ProtocolError("Tower summary after run closure");
        drafts.push(
          emit("reasoning.completed", {
            messageId: "tower:summary:" + (state.sequence + 1),
            visibility: "public-summary",
            text: context.publicSummary,
          }),
        );
      }
      return drafts;
    }
    case "tool_use": {
      // A child call belongs to the subagent timeline, never the main one.
      if (e.parentToolId != null) return [];
      if (tool?.kind === "tool") {
        if (tool.name !== e.name) throw new ProtocolError("Tower tool identity changed");
        return [];
      }
      if (closed) throw new ProtocolError("New Tower tool after run closure");
      return [
        ...seal(),
        emit("tool.started", {
          callId: e.id,
          name: e.name,
          ...(context.publicInput !== undefined && { input: context.publicInput }),
        }),
      ];
    }
    case "tool_progress": {
      if (
        tool?.kind !== "tool" ||
        tool.status !== "running" ||
        e.kind !== "output" ||
        context.publicTerminalDelta === undefined
      )
        return [];
      return [
        emit("terminal.output", {
          terminalId: tool.id,
          callId: tool.id,
          mode: "delta",
          text: context.publicTerminalDelta,
          truncated: e.truncated === true,
        }),
      ];
    }
    case "tool_result": {
      if (tool?.kind !== "tool") return [];
      if (typeof e.ok !== "boolean" || (e.denied !== undefined && typeof e.denied !== "boolean"))
        throw new ProtocolError("Invalid Tower tool result");
      const status = e.denied ? "denied" : e.ok ? "succeeded" : "failed";
      // Replayed results and rollout detail backfills must not close the same tool twice.
      if (tool.status !== "running" && tool.status !== status)
        throw new ProtocolError("Conflicting Tower tool result");
      const drafts: DraftEvent[] = [];
      if (context.publicDiff) {
        const data = { ...context.publicDiff, callId: tool.id };
        const old = state.entries.get(identity("diff", runId, data.changeId));
        if (old?.kind === "diff" && old.value.callId !== tool.id)
          throw new ProtocolError("Tower diff identity changed");
        if (old?.kind !== "diff" || canonical(old.value) !== canonical(data)) {
          if (closed) throw new ProtocolError("Tower diff after run closure");
          drafts.push(emit("diff.updated", data));
        }
      }
      if (tool.status === "running")
        drafts.push(
          emit("tool.completed", {
            callId: tool.id,
            status,
            ...(context.publicOutput !== undefined && { output: context.publicOutput }),
          }),
        );
      return drafts;
    }
    case "plan": {
      if (!Array.isArray(e.items)) throw new ProtocolError("Invalid Tower plan");
      const activityId = "tower:plan";
      const old = state.entries.get(identity("activity", runId, activityId));
      const prior = old?.kind === "activity" ? old.value : undefined;
      const steps = e.items.map((item, i) => {
        const { text, state } = fields(item);
        const status =
          state === "done"
            ? "succeeded"
            : state === "doing"
              ? "running"
              : state === "todo"
                ? "pending"
                : undefined;
        return { id: String(i + 1), label: text, status };
      });
      if (prior?.steps && canonical(steps) === canonical(prior.steps)) return [];
      if (closed) throw new ProtocolError("Tower plan after run closure");
      const completed = steps.filter((step) => step.status === "succeeded").length;
      const complete = steps.length > 0 && steps.length === completed;
      return [
        ...(prior ? [] : seal()),
        emit("activity.snapshot", {
          activityId,
          revision: (prior?.revision ?? 0) + 1,
          title: "计划",
          kind: "plan",
          status: complete ? "succeeded" : "running",
          steps,
          ...(steps.length > 0 && { completed, total: steps.length }),
        }),
      ];
    }
    case "permission": {
      if (typeof e.id !== "string" || state.entries.has(identity("approval", runId, e.id)))
        return [];
      if (!context.publicApprovalTitle) return seal();
      if (closed) throw new ProtocolError("Tower approval after run closure");
      return [
        ...seal(),
        emit("approval.requested", {
          requestId: e.id,
          title: context.publicApprovalTitle,
          options: [
            { id: "once", label: "允许一次", effect: "allow", scope: "once" },
            ...(context.alwaysScope
              ? [{ id: "always", label: "始终允许", effect: "allow", scope: context.alwaysScope }]
              : []),
            { id: "deny", label: "拒绝", effect: "deny", scope: "once" },
          ],
        }),
      ];
    }
    case "context_reset":
      return e.reason === "compact" ? usage(e, context) : [];
    case "usage":
      return usage(e, context);
    case "error":
      return [emit("run.diagnostic", { code: "tower.agent_error" })];
    default:
      // "idle" is also emitted for interrupted and failed turns, including queued work.
      return [];
  }
}
