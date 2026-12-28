import {
  isClosed,
  ProtocolError,
  ResyncRequired,
  type AgentEvent,
  type Body,
  type Entry,
  type Payload,
  type Run,
  type Tool,
} from "./types.js";
import { canonical, checkAnswers } from "./validation.js";

export function identity(kind: string, runId: string | null, id: string) {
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
type Child = Payload<"delegation.observed">;
function mergeChild(
  current: Child | undefined,
  incoming: Child,
): Child | undefined {
  // Unversioned producers describe the first attempt. Only an explicit
  // higher attempt may replace a closed child and reset its metadata.
  if (current) {
    const attempt = (incoming.attempt ?? 1) - (current.attempt ?? 1);
    if (attempt < 0) return;
    if (attempt > 0) current = undefined;
  }
  if (current?.revision && (incoming.revision ?? 0) < current.revision) return;
  if (
    current?.agentId &&
    incoming.agentId &&
    incoming.agentId !== current.agentId
  )
    throw new ProtocolError("Delegation identity changed");

  const next = { ...current, ...incoming };
  if (incoming.phase === "ended") {
    if (incoming.status === "running" || incoming.status === "pending")
      throw new ProtocolError("Conflicting delegation end");
    if (!incoming.status && current?.phase !== "ended") next.status = "unknown";
  } else if (
    incoming.status &&
    ["succeeded", "failed", "interrupted", "closed"].includes(incoming.status)
  ) {
    next.phase = "ended";
  }
  if (current?.revision && current.revision === incoming.revision) {
    if (canonical(current) !== canonical(next))
      throw new ProtocolError("Delegation revision conflict");
    return;
  }
  if (current?.phase === "ended") {
    if (next.phase !== "ended") return;
    // Shutdown and missing proof cannot replace an established outcome.
    if (
      current.status &&
      current.status !== "unknown" &&
      current.status !== "closed"
    ) {
      if (next.status === "unknown" || next.status === "closed") return;
      if (current.status !== next.status)
        throw new ProtocolError("Delegation outcome conflict");
    }
  }
  return next;
}

export function applyEntry(
  e: AgentEvent,
  run: Run | undefined,
  entries: Map<string, Entry>,
) {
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
    e.type === "activity.snapshot" &&
    old?.kind === "activity" &&
    old.value.revision === e.data.revision
  ) {
    const original = old.settledFrom
      ? { ...old.value, status: old.settledFrom }
      : old.value;
    if (canonical(original) !== canonical(e.data))
      throw new ProtocolError("Activity revision conflict");
    return;
  }
  if (
    isClosed(run?.status) &&
    !(
      e.type === "tool.completed" &&
      old?.kind === "tool" &&
      old.status === "ready" &&
      run?.pendingToolCallIds?.includes(e.data.callId)
    ) &&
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
      // Never concatenate an unmarked, pre-reducer entry into a public delta.
      if (prev?.kind === "reasoning" && prev.visibility !== "public-summary")
        throw new ResyncRequired("Missing public summary marker");
      const complete = e.type.endsWith(".completed");
      save({
        ...(e.type === "reasoning.delta" || e.type === "reasoning.completed"
          ? { kind: "reasoning" as const, visibility: e.data.visibility }
          : { kind: "message" as const }),
        role,
        text:
          complete || e.type === "message.snapshot"
            ? e.data.text
            : (prev?.text ?? "") + e.data.text,
        status: complete ? "complete" : "streaming",
        parts: "parts" in e.data ? e.data.parts : prev?.parts,
        phase: "phase" in e.data ? e.data.phase : prev?.phase,
      });
      // Only an existing message with unchanged visibility can reuse its
      // page index. The role and identity were checked above.
      return (
        old?.kind === "message" &&
        family === "message" &&
        (!("phase" in e.data) || e.data.phase === old.phase)
      );
    }
    case "tool.input.delta":
    case "tool.input.ready":
    case "tool.started":
    case "tool.progress":
    case "tool.completed": {
      let tool: Tool =
        old?.kind === "tool"
          ? old
          : {
              kind: "tool" as const,
              partial: "",
              name: ("name" in e.data && e.data.name) || "tool",
              ...(e.type === "tool.progress" && { namePending: true as const }),
              status: "preparing" as const,
            };
      if (!["preparing", "ready", "running"].includes(tool.status))
        throw new ProtocolError("Tool already closed");
      const progressOnly = tool.namePending;
      if ("name" in e.data && e.data.name && old) {
        if (progressOnly) {
          const { namePending, ...prior } = tool;
          tool = { ...prior, name: e.data.name };
        } else if (tool.name !== e.data.name)
          throw new ProtocolError("Tool identity changed");
      }
      if (e.type === "tool.input.delta") {
        if (tool.status !== "preparing")
          throw new ProtocolError("Late tool argument");
        save({ ...tool, partial: tool.partial + e.data.text });
      } else if (e.type === "tool.input.ready") {
        if (tool.status === "running" && !progressOnly)
          throw new ProtocolError("Late tool parameters");
        save({
          ...tool, status: progressOnly ? "running" : "ready",
          input: e.data.input, partial: "",
        });
      } else if (e.type === "tool.started")
        // A missing input retains streamed arguments. An explicit JSON null replaces them.
        save({
          ...tool,
          status: "running",
          ...(e.data.input !== undefined && {
            input: e.data.input,
            partial: "",
          }),
        });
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
      if (
        old.request.continuation?.key !== e.data.continuation?.key ||
        old.request.continuation?.originRunId !==
          e.data.continuation?.originRunId
      )
        throw new ProtocolError("Mismatched request continuation");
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
      if (
        old.request.continuation?.key !== e.data.continuation?.key ||
        old.request.continuation?.originRunId !==
          e.data.continuation?.originRunId
      )
        throw new ProtocolError("Mismatched request continuation");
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
        value: { ...old.value, ...e.data },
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
    case "prompt.injection":
      if (old?.kind === "prompt" && old.value.state !== "deferred") {
        if (e.data.state === "deferred" || e.data.state === old.value.state ||
            (old.value.state === "applied" && e.data.state === "accepted")) return;
        if (!(old.value.state === "accepted" && e.data.state === "applied"))
          throw new ProtocolError("Conflicting prompt delivery receipt");
      }
      save({ kind: "prompt", value: e.data });
      break;
    case "input.receipt":
      if (old?.kind === "input" && canonical(old.value) !== canonical(e.data))
        throw new ProtocolError("Conflicting input receipt");
      save({ kind: "input", value: e.data });
      break;
    case "delegation.observed": {
      const value = mergeChild(
        old?.kind === "delegation" ? old.value : undefined,
        e.data,
      );
      if (value) save({ kind: "delegation", value });
      break;
    }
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
