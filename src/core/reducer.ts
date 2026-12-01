import {
  createConversation,
  isClosed,
  ProtocolError,
  ResyncRequired,
  type AgentEvent,
  type Body,
  type ConversationState,
  type Entry,
  type Run,
  type Tool,
} from "./types.js";
import { maxRecent, maxBytes, digestBytes } from "./history-window.js";
import { canonical, checkAnswers, parseAgentEvent } from "./validation.js";

function identity(kind: string, runId: string | null, id: string) {
  return JSON.stringify([kind, runId, id]);
}
function entityId(e: AgentEvent): string {
  const d = e.data;
  if ("changeId" in d) return d.changeId;
  if ("terminalId" in d) return d.terminalId;
  if ("nativeChildId" in d) return d.nativeChildId;
  if ("clientRequestId" in d) return d.clientRequestId;
  if ("messageId" in d) return d.messageId;
  if ("requestId" in d) return d.requestId;
  if ("activityId" in d) return d.activityId;
  if ("artifactId" in d) return JSON.stringify([d.artifactId, d.version]);
  if ("callId" in d && d.callId) return d.callId;
  if ("taskId" in d && d.taskId) return d.taskId;
  if ("observationId" in d) return d.observationId;
  if ("entityId" in d) return JSON.stringify([d.namespace, d.kind, d.entityId]);
  throw new ProtocolError("Missing entity identity");
}
function settle(entries: Map<string, Entry>, runId: string) {
  for (const [key, e] of entries) {
    if (e.runId !== runId || !("status" in e)) continue;
    if (
      (e.kind === "message" || e.kind === "reasoning") &&
      e.status === "streaming"
    )
      entries.set(key, { ...e, status: "interrupted" });
    if (
      e.kind === "tool" &&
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
    runs.set(e.runId, {
      id: e.runId,
      status: "running",
      meta: {},
      ...run,
      options: { ...run?.options, ...e.data },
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
    runs.set(e.runId, {
      id: e.runId,
      capabilities: run?.capabilities,
      options: run?.options,
      status,
      meta: e.type === "run.started" ? e.data : (run?.meta ?? {}),
      error:
        e.type === "run.status" ? (e.data.error ?? run?.error) : run?.error,
      code: e.type === "run.status" ? (e.data.code ?? run?.code) : run?.code,
    });
    if (isClosed(status)) settle(entries, e.runId);
    return;
  }
  const family = e.type.split(".")[0],
    id = entityId(e);
  const key = identity(
      family,
      ["task", "artifact"].includes(family) ? null : e.runId,
      id,
    ),
    old = entries.get(key);
  const owner = {
    key,
    id,
    runId: old ? old.runId : e.runId,
    createdAt: old?.createdAt ?? e.createdAt,
  };
  const save = (body: Body) => entries.set(key, { ...body, ...owner });
  if (
    isClosed(run?.status) &&
    [
      "tool",
      "message",
      "reasoning",
      "approval",
      "interaction",
      "activity",
      "diff",
      "terminal",
    ].includes(family)
  )
    throw new ProtocolError("New execution content after closure");
  switch (e.type) {
    case "message.snapshot":
    case "message.delta":
    case "message.completed":
    case "reasoning.delta":
    case "reasoning.completed": {
      const prev =
        old?.kind === "message" || old?.kind === "reasoning" ? old : undefined;
      const role = "role" in e.data ? e.data.role : "assistant";
      if (prev && (prev.role !== role || prev.status === "complete"))
        throw new ProtocolError("Closed or inconsistent message");
      const complete = e.type.endsWith(".completed");
      save({
        kind: family === "message" ? "message" : "reasoning",
        role,
        text:
          complete || e.type === "message.snapshot"
            ? e.data.text
            : (prev?.text ?? "") + e.data.text,
        status: complete ? "complete" : "streaming",
        parts: "parts" in e.data ? e.data.parts : prev?.parts,
        phase: "phase" in e.data ? e.data.phase : prev?.phase,
      });
      break;
    }
    case "tool.input.delta":
    case "tool.input.ready":
    case "tool.started":
    case "tool.progress":
    case "tool.completed": {
      const tool: Tool =
        old?.kind === "tool"
          ? old
          : {
              kind: "tool" as const,
              partial: "",
              name: ("name" in e.data && e.data.name) || id,
              status: "preparing" as const,
            };
      if (!["preparing", "ready", "running"].includes(tool.status))
        throw new ProtocolError("Tool already closed");
      if ("name" in e.data && e.data.name && old && tool.name !== e.data.name)
        throw new ProtocolError("Tool identity changed");
      if (e.type === "tool.input.delta") {
        if (tool.status !== "preparing")
          throw new ProtocolError("Late tool argument");
        save({ ...tool, partial: tool.partial + e.data.text });
      } else if (e.type === "tool.input.ready") {
        if (tool.status === "running")
          throw new ProtocolError("Late tool parameters");
        save({ ...tool, status: "ready", input: e.data.input, partial: "" });
      } else if (e.type === "tool.started")
        save({ ...tool, status: "running", input: e.data.input ?? tool.input });
      else if (e.type === "tool.progress")
        save({ ...tool, status: "running", progress: e.data });
      else
        save({
          ...tool,
          status: e.data.status,
          output: e.data.output,
          error: e.data.error,
          contentRef: e.data.contentRef,
        });
      break;
    }
    case "interaction.requested":
    case "approval.requested": {
      if (old) throw new ProtocolError("Request ID already used");
      const keys =
        e.type === "approval.requested"
          ? e.data.options.map((o) => o.id)
          : e.data.questions.map((q) => q.id);
      if (new Set(keys).size !== keys.length)
        throw new ProtocolError("Duplicate request options or questions");
      if (e.type === "approval.requested")
        save({ kind: "approval", request: e.data, status: "pending" });
      else save({ kind: "interaction", request: e.data, status: "pending" });
      break;
    }
    case "approval.resolved":
    case "approval.expired": {
      if (old?.kind !== "approval" || old.status !== "pending")
        throw new ProtocolError("No pending approval");
      if (e.type === "approval.expired")
        save({ ...old, status: "expired", reason: e.data.reason });
      else {
        if (!old.request.options.some((o) => o.id === e.data.optionId))
          throw new ProtocolError("Unoffered option");
        save({ ...old, status: "resolved", optionId: e.data.optionId });
      }
      break;
    }
    case "interaction.answered":
    case "interaction.expired": {
      if (old?.kind !== "interaction" || old.status !== "pending")
        throw new ProtocolError("No pending question");
      if (e.type === "interaction.expired")
        save({ ...old, status: "expired", reason: e.data.reason });
      else {
        checkAnswers(old.request, e.data.answers);
        save({ ...old, status: "answered", answers: e.data.answers });
      }
      break;
    }
    case "activity.snapshot":
    case "activity.delta": {
      const current = old?.kind === "activity" ? old.value : undefined;
      if (current && e.data.revision <= current.revision)
        throw new ProtocolError("Stale activity");
      if (e.type === "activity.snapshot")
        save({ kind: "activity", value: e.data });
      else {
        if (!current || current.revision !== e.data.baseRevision)
          throw new ResyncRequired("Missing activity baseline");
        save({
          kind: "activity",
          value: { ...current, ...e.data.changes, revision: e.data.revision },
        });
      }
      break;
    }
    case "task.linked":
      if (old) throw new ProtocolError("Duplicate task origin");
      save({ kind: "task", value: e.data });
      break;
    case "task.updated": {
      if (old?.kind !== "task") throw new ResyncRequired("Missing task origin");
      if (e.data.revision <= old.value.revision)
        throw new ProtocolError("Stale task revision");
      save({
        kind: "task",
        value: {
          ...old.value,
          ...e.data,
          originRunId: old.value.originRunId,
          originMessageId: old.value.originMessageId,
        },
      });
      break;
    }
    case "artifact.saved":
      if (!old) save({ kind: "artifact", value: e.data });
      else if (
        old.kind !== "artifact" ||
        canonical(old.value) !== canonical(e.data)
      )
        throw new ProtocolError("Artifact version conflict");
      break;
    case "diff.updated":
      save({ kind: "diff", value: e.data });
      break;
    case "terminal.output": {
      const previous =
        old?.kind === "terminal" && e.data.mode === "delta"
          ? old.value
          : undefined;
      const full = (previous?.text ?? "") + e.data.text;
      let start = Math.max(0, full.length - 65536);
      if (
        start &&
        full.charCodeAt(start) >= 0xdc00 &&
        full.charCodeAt(start) <= 0xdfff
      )
        start++;
      save({
        kind: "terminal",
        value: {
          ...e.data,
          mode: "snapshot",
          text: full.slice(start),
          truncated:
            e.data.truncated || Boolean(previous?.truncated) || start > 0,
        },
      });
      break;
    }
    case "input.receipt":
      if (old?.kind === "input" && canonical(old.value) !== canonical(e.data))
        throw new ProtocolError("Conflicting input receipt");
      save({ kind: "input", value: e.data });
      break;
    case "delegation.observed":
      save({
        kind: "delegation",
        value: { ...(old?.kind === "delegation" ? old.value : {}), ...e.data },
      });
      break;
    case "usage.observed":
    case "extension.published": {
      if (
        (old?.kind === "usage" || old?.kind === "extension") &&
        e.data.revision <= old.value.revision
      )
        throw new ProtocolError("Stale revision");
      if (e.type === "usage.observed") save({ kind: "usage", value: e.data });
      else save({ kind: "extension", value: e.data });
      break;
    }
  }
}
export function applyEvents(
  state: ConversationState,
  values: readonly unknown[],
): ConversationState {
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
    apply(event, runs, entries);
    seen.set(event.id, digest);
    bytes += digestBytes(digest);
    while (seen.size && (seen.size > limit || bytes > maxBytes)) {
      const [id, oldest] = seen.entries().next().value!;
      bytes -= digestBytes(oldest);
      seen.delete(id);
    }
    sequence = event.sequence;
  }
  return sequence === state.sequence
    ? state
    : { ...state, sequence, runs, entries, seen, seenBytes: bytes };
}
export const replayEvents = (id: string, events: readonly unknown[]) =>
  applyEvents(createConversation(id), events);
