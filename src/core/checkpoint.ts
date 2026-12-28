import {
  assertFullHistory,
  maxRecent,
  maxBytes,
  digestBytes,
} from "./history-window.js";
import { applyEvents } from "./reducer.js";
import { canonical, parseAgentEvent } from "./validation.js";
import {
  createConversation,
  ResyncRequired,
  type AgentEvent,
  type ConversationState,
  type Entry,
  type EventType,
} from "./types.js";

type Row = {
  type: EventType;
  data: unknown;
  runId: string | null;
  createdAt: string;
};
export interface ConversationCheckpoint {
  version: 1;
  sessionId: string;
  through: number;
  /** A compact replay basis in public event shapes. These rows have no durable event identities. */
  rows: Row[];
  recent: AgentEvent[];
}
const runTime = "1970-01-01T00:00:00Z";
function entityRows(e: Entry, rows: Row[]) {
  const add = (type: EventType, data: unknown) =>
    rows.push({ type, data, runId: e.runId, createdAt: e.createdAt });
  switch (e.kind) {
    case "message":
    case "reasoning": {
      if (e.kind === "message")
        add(
          e.status === "complete" ? "message.completed" : "message.snapshot",
          {
            messageId: e.id,
            role: e.role,
            text: e.text,
            phase: e.phase,
            parts: e.parts,
          },
        );
      else {
        if (e.visibility !== "public-summary")
          throw new ResyncRequired("Missing public summary marker");
        add(
          e.status === "complete" ? "reasoning.completed" : "reasoning.delta",
          { messageId: e.id, text: e.text, visibility: e.visibility },
        );
      }
      return;
    }
    case "tool": {
      if (e.namePending && e.progress) {
        // A manufactured name here would conflict with the first real one
        // after reconnect. The progress frame alone establishes the call.
        add("tool.progress", e.progress);
        if (e.status !== "running")
          add("tool.completed", {
            callId: e.id, status: e.status, output: e.output,
            error: e.error, contentRef: e.contentRef,
          });
        return;
      }
      const common = { callId: e.id, name: e.name };
      // Start with an input delta so a partial call with no known arguments survives.
      add("tool.input.delta", { ...common, text: e.partial });
      if (e.input !== undefined || e.status === "ready")
        add("tool.input.ready", { ...common, input: e.input });
      if (e.status === "running")
        add("tool.started", { ...common, input: e.input });
      if (e.progress) add("tool.progress", e.progress);
      if (!["preparing", "ready", "running"].includes(e.status))
        add("tool.completed", {
          ...common,
          status: e.status,
          output: e.output,
          error: e.error,
          contentRef: e.contentRef,
        });
      return;
    }
    case "approval":
    case "interaction": {
      add(
        e.kind === "approval" ? "approval.requested" : "interaction.requested",
        e.request,
      );
      const base = { requestId: e.id, continuation: e.request.continuation };
      if (e.status === "expired")
        add(
          e.kind === "approval" ? "approval.expired" : "interaction.expired",
          { ...base, reason: e.reason },
        );
      else if (e.kind === "approval" && e.status === "resolved")
        add("approval.resolved", { ...base, optionId: e.optionId });
      else if (e.kind === "interaction" && e.status === "answered")
        add("interaction.answered", { ...base, answers: e.answers });
      return;
    }
    case "activity":
      // Reapply run closure on restore. A source-only end may still receive
      // an authoritative run outcome, unlike an explicit terminal activity.
      add(
        "activity.snapshot",
        e.settledFrom ? { ...e.value, status: e.settledFrom } : e.value,
      );
      return;
    case "task":
      add("task.linked", e.value);
      return;
    case "artifact":
      add("artifact.saved", e.value);
      return;
    case "usage":
      add("usage.observed", e.value);
      return;
    case "extension":
      add("extension.published", e.value);
      return;
    case "delegation":
      add("delegation.observed", e.value);
      return;
    case "diff":
      add("diff.updated", e.value);
      return;
    case "terminal":
      add("terminal.output", e.value);
      return;
    case "prompt":
      add("prompt.injection", e.value);
      return;
    case "input":
      add("input.receipt", e.value);
      return;
  }
}
export function createCheckpoint(
  state: ConversationState,
): ConversationCheckpoint {
  assertFullHistory(state);
  const rows: Row[] = [];
  for (const run of state.runs.values())
    rows.push({
      runId: run.id,
      createdAt: runTime,
      type: "run.started",
      data: run.meta,
    });
  for (const r of state.runs.values())
    if (r.capabilities)
      rows.push({
        runId: r.id,
        createdAt: runTime,
        type: "run.capabilities",
        data: r.capabilities,
      });
  for (const r of state.runs.values())
    if (r.options)
      rows.push({
        runId: r.id,
        createdAt: runTime,
        type: "run.options",
        data: r.options,
      });
  for (const entry of state.entries.values()) entityRows(entry, rows);
  for (const run of state.runs.values())
    rows.push({
      runId: run.id,
      createdAt: runTime,
      type: "run.status",
      data: {
        status: run.status,
        error: run.error,
        code: run.code,
        ...(run.pendingToolCallIds?.length
          ? { pendingToolCallIds: run.pendingToolCallIds }
          : {}),
      },
    });
  const recent: AgentEvent[] = [];
  let bytes = 0;
  const tail: string[] = [];
  let skip = Math.max(0, state.seen.size - maxRecent);
  for (const digest of state.seen.values()) {
    if (skip > 0) skip--;
    else tail.push(digest);
  }
  for (const digest of tail.reverse()) {
    bytes += digestBytes(digest);
    if (bytes > maxBytes) break;
    recent.push(JSON.parse(digest));
  }
  // Normalize optional fields to the same representation as the JSON transport.
  return {
    version: 1,
    sessionId: state.sessionId,
    through: state.sequence,
    rows: JSON.parse(JSON.stringify(rows)),
    recent: recent.reverse(),
  };
}
export function restoreCheckpoint(
  sessionId: string,
  value: unknown,
): ConversationState {
  const c = value as ConversationCheckpoint;
  try {
    if (
      c?.version !== 1 ||
      c.sessionId !== sessionId ||
      !Number.isSafeInteger(c.through) ||
      c.through < 0 ||
      !Array.isArray(c.rows) ||
      (!c.through && c.rows.length) ||
      !Array.isArray(c.recent) ||
      c.recent.length > maxRecent
    )
      throw Error("Invalid checkpoint header");
    const baseline = applyEvents(
      createConversation(sessionId),
      c.rows.map((row, i) => ({
        version: 1,
        sessionId,
        id: "checkpoint-" + i,
        sequence: i + 1,
        createdAt: row.createdAt,
        runId: row.runId,
        type: row.type,
        data: row.data,
      })),
    );
    const seen = new Map<string, string>();
    let last = 0,
      bytes = 0;
    for (const raw of c.recent) {
      const e = parseAgentEvent(raw);
      if (
        e.sessionId !== sessionId ||
        e.sequence <= last ||
        e.sequence > c.through ||
        seen.has(e.id)
      )
        throw Error("Invalid duplicate window");
      const digest = canonical(e);
      bytes += digestBytes(digest);
      if (bytes > maxBytes) throw Error("Duplicate window exceeds limit");
      seen.set(e.id, digest);
      last = e.sequence;
    }
    return {
      ...baseline,
      sequence: c.through,
      seen,
      seenBytes: bytes,
      seenLimit: maxRecent,
    };
  } catch {
    throw new ResyncRequired("Invalid conversation checkpoint");
  }
}
