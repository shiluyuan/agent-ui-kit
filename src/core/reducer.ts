import {
  createConversation,
  isClosed,
  ProtocolError,
  ResyncRequired,
  type AgentEvent,
  type ConversationState,
  type Entry,
  type Run,
} from "./types.js";
import { reuseTimelineIndex } from "./timeline-index.js";
import { applyEntry } from "./entry-reducer.js";
import {
  assertFullHistory,
  maxRecent,
  maxBytes,
  digestBytes,
} from "./history-window.js";
import { canonical, parseAgentEvent } from "./validation.js";

function settle(
  entries: Map<string, Entry>,
  runId: string,
  outcome: Run["status"],
  pending: readonly string[] = [],
) {
  for (const [key, e] of entries) {
    if (e.runId !== runId) continue;
    if (e.kind === "activity" && e.value.kind === "plan") {
      const previous = e.settledFrom ?? e.value.status;
      if (previous !== "queued" && previous !== "running") continue;
      const { steps, completed, total } = e.value;
      const complete =
        steps?.length &&
        steps.every((s) => s.status === "succeeded") &&
        (total === undefined || completed === undefined || completed === total);
      const status =
        outcome === "failed" ||
        outcome === "cancelled" ||
        outcome === "interrupted"
          ? outcome
          : outcome === "succeeded" && complete
            ? "succeeded"
            : "ended";
      entries.set(key, {
        ...e,
        settledFrom: previous,
        value: { ...e.value, status },
      });
      continue;
    }
    if (
      (e.kind === "message" || e.kind === "reasoning") &&
      e.status === "streaming"
    )
      entries.set(key, { ...e, status: "interrupted" });
    if (
      e.kind === "tool" &&
      !(e.status === "ready" && pending.includes(e.id)) &&
      ["preparing", "ready", "running"].includes(e.status)
    )
      entries.set(key, { ...e, status: "unknown" });
    if (
      (e.kind === "interaction" || e.kind === "approval") &&
      e.status === "pending"
    )
      entries.set(key, { ...e, status: "expired", reason: "run_closed" });
  }
}
function apply(
  e: AgentEvent,
  runs: Map<string, Run>,
  entries: Map<string, Entry>,
) {
  const run = e.runId === null ? undefined : runs.get(e.runId);
  if (e.type === "run.options") {
    if (!e.runId) throw new ProtocolError("Missing run identity");
    const options = { ...run?.options, ...e.data };
    if (e.data.models?.length === 0 && e.data.currentModelId === undefined)
      delete options.currentModelId;
    if (e.data.modes?.length === 0 && e.data.currentModeId === undefined)
      delete options.currentModeId;
    runs.set(e.runId, {
      id: e.runId,
      status: "running",
      meta: {},
      ...run,
      options,
    });
    return;
  }
  if (e.type === "run.capabilities") {
    if (!e.runId) throw new ProtocolError("Missing run identity");
    runs.set(e.runId, {
      id: e.runId,
      status: "running",
      meta: {},
      ...run,
      capabilities: e.data,
    });
    return;
  }
  if (e.type === "run.diagnostic") {
    if (!e.runId) throw new ProtocolError("Missing Run");
    runs.set(e.runId, {
      id: e.runId,
      status: "running",
      meta: {},
      ...run,
      code: e.data.code,
    });
    return;
  }
  if (e.type === "run.started" || e.type === "run.status") {
    if (!e.runId) throw new ProtocolError("Missing Run");
    const status = e.type === "run.started" ? "running" : e.data.status;
    if (isClosed(run?.status) && status !== run?.status) {
      // A source-only end can arrive on either side of an authoritative outcome.
      if (status === "ended") return;
      if (
        run?.status !== "ended" ||
        !["succeeded", "failed", "cancelled", "interrupted"].includes(status)
      )
        throw new ProtocolError("Closed Run cannot resume");
    }
    if (e.type === "run.started" && e.data.parentRunId) {
      const parents = new Set([e.runId]);
      let parent: string | undefined = e.data.parentRunId;
      while (parent) {
        if (parents.has(parent)) throw new ProtocolError("Cyclic run tree");
        parents.add(parent);
        parent = runs.get(parent)?.meta.parentRunId;
      }
    }
    if (e.type === "run.status" && e.data.pendingToolCallIds?.length) {
      const ready = new Set<string>();
      for (const item of entries.values()) {
        if (
          item.runId === e.runId &&
          item.kind === "tool" &&
          item.status === "ready"
        )
          ready.add(item.id);
      }
      if (
        !e.data.pendingToolCallIds.every((id) => ready.delete(id)) ||
        (isClosed(run?.status) &&
          canonical(run?.pendingToolCallIds ?? []) !==
            canonical(e.data.pendingToolCallIds))
      )
        throw new ProtocolError("Invalid pending tool receipt");
    }
    const pending =
      e.type === "run.status"
        ? isClosed(run?.status)
          ? run?.pendingToolCallIds
          : e.data.pendingToolCallIds
        : undefined;
    if (pending?.length && status !== "succeeded" && status !== "paused")
      throw new ProtocolError(
        "Pending tools require a successful or paused run",
      );
    runs.set(e.runId, {
      id: e.runId,
      ...(pending?.length ? { pendingToolCallIds: pending } : {}),
      capabilities: run?.capabilities,
      options: run?.options,
      status,
      meta: e.type === "run.started" ? e.data : (run?.meta ?? {}),
      error:
        e.type === "run.status" ? (e.data.error ?? run?.error) : run?.error,
      code: e.type === "run.status" ? (e.data.code ?? run?.code) : run?.code,
    });
    if (isClosed(status)) settle(entries, e.runId, status, pending);
    return;
  }
  const sameLayout = applyEntry(e, run, entries);
  if (
    e.type === "tool.completed" &&
    run?.pendingToolCallIds?.includes(e.data.callId)
  ) {
    const { pendingToolCallIds, ...base } = run;
    const ids = pendingToolCallIds.filter((id) => id !== e.data.callId);
    runs.set(run.id, ids.length ? { ...base, pendingToolCallIds: ids } : base);
  }
  return sameLayout;
}
export function applyEvents(
  state: ConversationState,
  values: readonly unknown[],
): ConversationState {
  assertFullHistory(state);
  if (!values.length) return state;
  const batch = values
    .map(parseAgentEvent)
    .sort((a, b) => a.sequence - b.sequence);
  const seen = new Map(state.seen),
    runs = new Map(state.runs),
    entries = new Map(state.entries);
  const limit = Math.min(state.seenLimit ?? maxRecent, maxRecent);
  let bytes =
    state.seenBytes ??
    [...seen.values()].reduce(
      (total, digest) => total + digestBytes(digest),
      0,
    );
  let sequence = state.sequence;
  let sameLayout = true;
  for (const event of batch) {
    if (event.sessionId !== state.sessionId)
      throw new ProtocolError("Different session");
    const digest = canonical(event);
    if (seen.has(event.id)) {
      if (seen.get(event.id) !== digest)
        throw new ProtocolError("Event ID conflict");
      continue;
    }
    if (event.sequence <= sequence)
      throw new ResyncRequired("Unseen historical event");
    if (!apply(event, runs, entries)) sameLayout = false;
    seen.set(event.id, digest);
    bytes += digestBytes(digest);
    while (seen.size && (seen.size > limit || bytes > maxBytes)) {
      const [id, oldest] = seen.entries().next().value!;
      bytes -= digestBytes(oldest);
      seen.delete(id);
    }
    sequence = event.sequence;
  }
  if (sequence === state.sequence) return state;
  const next = { ...state, sequence, runs, entries, seen, seenBytes: bytes };
  if (sameLayout) reuseTimelineIndex(state, next);
  return next;
}
export const replayEvents = (id: string, events: readonly unknown[]) =>
  applyEvents(createConversation(id), events);
