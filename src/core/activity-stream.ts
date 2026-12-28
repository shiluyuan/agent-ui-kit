import type { AgentEvent, ConversationState, Entry, EventType, Payload } from "./types.js";
import { activityKey, mergeWorkActivities, settleWorkActivity } from "./activity-lifecycle.js";
import validate from "./generated/validate.js";

export { activityKey, mergeWorkActivities };
export { settleWorkActivities } from "./activity-lifecycle.js";
export { isWorkActivity } from "./activity-validation.js";

/** A public, host-authorized snapshot of an operation. Never pass provider packets here. */
export interface WorkActivity {
  /** Stable for every update to this operation, distinct for each new attempt. */
  id: string;
  runId?: string;
  /** Kernel event kind that produced this activity when projected from a live frame. */
  eventType?: EventType;
  /** Source event timestamp, when projected from a live frame. */
  createdAt?: string;
  /** Monotonic Kernel runtime sequence for replay/order diagnostics. */
  sequence?: number;
  /** Stable tool identity across input, progress and completion frames. */
  callId?: string;
  /** A public summary and assistant commentary may share a message ID. */
  commentaryKind?: "message" | "reasoning";
  /** An updated child can have an unknown status before its terminal observation. */
  delegationPhase?: Payload<"delegation.observed">["phase"];
  /** Native child attempts can restart under the same child identifier. */
  attempt?: number;
  /** Source revision for an activity or delegation. */
  revision?: number;
  baseRevision?: number;
  completed?: number;
  total?: number;
  /** Delta text appends to the same terminal. A snapshot replaces it. */
  terminalId?: string;
  outputMode?: "delta" | "snapshot";
  /** Extra folding boundary, e.g. the current phase of a plan. */
  groupKey?: string;
  kind: "commentary" | "plan" | "tool" | "terminal" | "diff" | "test" |
    "file" | "command" | "approval" | "status" | "delegation";
  status: WorkActivityStatus;
  title: string;
  target?: string;
  detail?: string;
  /** Already bounded text, with sensitive content removed by the host. */
  output?: string;
  path?: string;
  file?: string;
  durationMs?: number;
  exitCode?: number;
  added?: number;
  removed?: number;
  steps?: readonly { label: string; status: WorkActivityStatus }[];
}

export type WorkActivityStatus =
  | "pending" | "running" | "succeeded" | "failed" | "denied" | "unknown" | "blocked" | "cancelled"
  | "interrupted" | "skipped" | "ended";

export type WorkActivityGroup =
  | { key: string; type: "item"; item: WorkActivity }
  | { key: string; type: "group"; items: readonly WorkActivity[]; counts: readonly { title: string; count: number }[] };

export interface GroupWorkOptions {
  groupThreshold?: number;
  query?: string;
}

export interface WorkActivitySelectionOptions {
  /** Include bounded assistant commentary entries in the activity stream. */
  includeCommentary?: boolean;
  /** Include public reasoning summaries. Private reasoning never enters state. */
  includeReasoning?: boolean;
  /** Include host-authorized tool output. Disabled by default. */
  includeOutput?: boolean;
}

function activityStatus(value: unknown): WorkActivityStatus {
  switch (value) {
    case "pending": case "preparing": case "ready": case "queued": return "pending";
    case "running": case "streaming": case "started": case "updated": return "running";
    case "succeeded": case "complete": case "completed": case "answered": case "resolved": return "succeeded";
    case "closed": return "ended";
    case "interrupted": case "skipped": case "ended": return value;
    case "failed": case "expired": return "failed";
    case "denied": return "denied";
    case "cancelled": case "canceled": return "cancelled";
    case "blocked": return "blocked";
    default: return "unknown";
  }
}

function toolKind(name: string): WorkActivity["kind"] {
  const value = name.toLowerCase();
  if (name === "commandExecution" || /terminal|shell|bash|powershell|command|exec/.test(value)) return "command";
  if (name === "fileChange" || /file|patch|edit|write/.test(value)) return "file";
  if (/test|check|lint|build/.test(value)) return "test";
  return "tool";
}

function bounded(value: unknown, limit = 4096) {
  if (typeof value !== "string") return;
  return value.length <= limit ? value : value.slice(0, limit - 1) + "…";
}


function jsonDetail(value: unknown) {
  if (typeof value === "string") return bounded(value);
  if (value === undefined) return;
  try {
    return bounded(JSON.stringify(value));
  } catch {
    return;
  }
}

function oneLine(value: string, limit = 512) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= limit ? text : text.slice(0, limit - 1) + "…";
}

function redactInline(value: string) {
  return value.replace(
    /((?:api[_-]?key|token|password|secret|authorization)["']?(?:\s*[:=]\s*|\s+))(?:bearer\s+)?(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    "$1[redacted]",
  );
}

function safeInvocation(value: unknown) {
  // Bare strings can be an entire prompt or script. Only inspect named fields.
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const source = value as Record<string, unknown>;
  const fields = ["command", "path", "file", "pattern", "query", "cwd", "description"];
  const parts: string[] = [];
  for (const field of fields) {
    const item = source[field];
    if (typeof item === "string" && item.trim()) {
      parts.push(field + "=" + redactInline(oneLine(item, 240)));
    }
  }
  return parts.length ? parts.join(" · ") : undefined;
}

function delegation(value: Payload<"delegation.observed">) {
  const { phase, status, summary, revision, attempt } = value;
  return {
    kind: "delegation" as const,
    delegationPhase: phase,
    status: activityStatus(status ?? (phase === "ended" ? "unknown" : phase)),
    title: bounded(summary, 512) || "delegation",
    ...(revision !== undefined && { revision }),
    ...(attempt !== undefined && { attempt }),
  };
}

function terminalSummary(value: unknown, includeOutput = false) {
  if (typeof value !== "string" || !value) return;
  const lines = value.split(/\r?\n/);
  const nonEmpty = lines.filter(line => line.trim());
  const bytes = new TextEncoder().encode(value).byteLength;
  const tail = includeOutput
    ? nonEmpty.slice(-2).map(line => redactInline(oneLine(line, 160))).join(" · ")
    : undefined;
  return [
    nonEmpty.length + " 行",
    bytes.toLocaleString() + " B",
    tail || undefined,
  ].filter(Boolean).join(" · ");
}

function activityFields(value: Payload<"activity.delta">["changes"]) {
  const { completed, total, steps } = value;
  return {
    title: value.title ?? "",
    status: activityStatus(value.status),
    detail: bounded(value.explanation),
    completed,
    total,
    ...(completed !== undefined && total !== undefined ? { target: String(completed) + " / " + total } : {}),
    ...(steps ? { steps: steps.map(step => ({ label: step.label, status: activityStatus(step.status) })) } : {}),
  };
}

/**
 * Projects one live Kernel event into the shared, host-authorized activity
 * shape. This preserves lifecycle facts without exposing provider packets.
 * Use workActivitiesForRun for replay snapshots and this helper for live
 * streams so products do not maintain separate event mappings.
 */
export function projectNativeActivity(
  event: AgentEvent,
  options: WorkActivitySelectionOptions = {},
): WorkActivity | undefined {
  // A downstream visibility filter may have removed the changes or steps.
  // Drop the incomplete observation without consuming its revision. Ingestion
  // still uses parseAgentEvent and rejects invalid wire frames.
  if ((event.type === "activity.delta" || event.type === "activity.snapshot") && !validate(event)) return;
  const data = event.data as Record<string, unknown>;
  const base = {
    runId: event.runId ?? undefined,
    eventType: event.type,
    createdAt: event.createdAt,
    sequence: event.sequence,
  };
  const identity =
    (typeof data.requestId === "string" && data.requestId) ||
    (typeof data.activityId === "string" && data.activityId) ||
    (typeof data.changeId === "string" && data.changeId) ||
    (typeof data.callId === "string" && data.callId) ||
    (typeof data.terminalId === "string" && data.terminalId) ||
    (typeof data.nativeChildId === "string" && data.nativeChildId) ||
    (typeof data.messageId === "string" && data.messageId) ||
    event.id;
  const name = typeof data.name === "string" && data.name ? data.name : event.type;
  switch (event.type) {
    case "tool.input.delta":
      return {
        ...base,
        id: identity,
        callId: typeof data.callId === "string" ? data.callId : undefined,
        kind: toolKind(name),
        status: "pending",
        title: name,
        detail: "参数生成中",
      };
    case "tool.input.ready":
      return {
        ...base,
        id: identity,
        callId: typeof data.callId === "string" ? data.callId : undefined,
        kind: toolKind(name),
        status: "pending",
        title: name,
        detail: safeInvocation(data.input) || "参数已准备",
      };
    case "tool.started":
      return {
        ...base,
        id: identity,
        callId: typeof data.callId === "string" ? data.callId : undefined,
        kind: toolKind(name),
        status: "running",
        title: name,
        detail: safeInvocation(data.input),
      };
    case "tool.progress":
      return {
        ...base,
        id: identity,
        callId: typeof data.callId === "string" ? data.callId : undefined,
        kind: toolKind(name),
        status: "running",
        title: name,
        detail: bounded(data.message),
        ...(data.completed !== undefined && data.total !== undefined
          ? { target: String(data.completed) + " / " + String(data.total) }
          : {}),
      };
    case "tool.completed": {
      const status = activityStatus(data.status);
      return {
        ...base,
        id: identity,
        callId: typeof data.callId === "string" ? data.callId : undefined,
        kind: toolKind(name),
        status,
        title: name,
        detail: bounded(data.error) || (options.includeOutput ? terminalSummary(jsonDetail(data.output), true) : undefined),
        ...(options.includeOutput && data.output !== undefined
          ? { output: jsonDetail(data.output) }
          : {}),
        ...(typeof data.durationMs === "number" && Number.isFinite(data.durationMs)
          ? { durationMs: data.durationMs }
          : {}),
        ...(typeof data.exitCode === "number" && Number.isInteger(data.exitCode)
          ? { exitCode: data.exitCode }
          : {}),
      };
    }
    case "activity.snapshot":
      return {
        ...base,
        id: identity,
        kind: data.kind === "plan" ? "plan" : "status",
        revision: event.data.revision,
        ...activityFields(event.data),
      };
    case "activity.delta":
      return {
        ...base,
        id: identity,
        kind: "status",
        revision: event.data.revision,
        baseRevision: event.data.baseRevision,
        ...activityFields(event.data.changes),
      };
    case "diff.updated":
      return {
        ...base,
        id: identity,
        kind: "diff",
        status: "succeeded",
        title: "diff",
        ...(typeof data.path === "string" ? { path: data.path } : {}),
        detail: data.truncated === true ? "输出已截断" : undefined,
      };
    case "terminal.output":
      return {
        ...base,
        id: identity,
        kind: "terminal",
        callId: event.data.callId,
        terminalId: event.data.terminalId,
        outputMode: event.data.mode,
        // A complete output snapshot is not the exit status of a linked call.
        status: !data.callId && data.mode === "snapshot" ? "succeeded" : "unknown",
        title: "terminal",
        ...(options.includeOutput && typeof data.text === "string"
          ? { output: bounded(data.text, 65536) }
          : {}),
        detail: [
          terminalSummary(data.text, options.includeOutput),
          data.truncated === true ? "输出已截断" : undefined,
        ].filter(Boolean).join(" · ") || undefined,
      };
    case "delegation.observed":
      return { ...base, id: identity, ...delegation(event.data) };
    case "approval.requested":
      return {
        ...base,
        id: identity,
        callId: event.data.callId,
        kind: "approval",
        status: "pending",
        title: typeof data.title === "string" ? data.title : "approval",
      };
    case "approval.resolved":
      return { ...base, id: identity, kind: "approval", status: "succeeded", title: "approval", detail: event.data.optionId };
    case "approval.expired":
      return { ...base, id: identity, kind: "approval", status: "failed", title: "approval", detail: bounded(data.reason) };
    case "interaction.requested":
      return {
        ...base,
        id: identity,
        kind: "status",
        status: "pending",
        title: typeof data.title === "string" && data.title ? data.title : "需要输入",
        detail: Array.isArray(data.questions) ? data.questions.length + " 个问题" : undefined,
      };
    case "interaction.answered":
      return { ...base, id: identity, kind: "status", status: "succeeded", title: "已收到回答" };
    case "interaction.expired":
      return {
        ...base,
        id: identity,
        kind: "status",
        status: "failed",
        title: "输入已过期",
        detail: bounded(data.reason),
      };
    case "reasoning.delta":
    case "reasoning.completed":
      if (options.includeReasoning && data.visibility === "public-summary")
        return { ...base, id: identity, kind: "commentary", commentaryKind: "reasoning", status: event.type.endsWith(".completed") ? "succeeded" : "running", title: "reasoning_summary", detail: bounded(data.text) };
      return;
    case "message.delta":
    case "message.completed":
      if (options.includeCommentary && data.role === "assistant" && data.phase === "commentary")
        return { ...base, id: identity, kind: "commentary", commentaryKind: "message", status: event.type.endsWith(".completed") ? "succeeded" : "running", title: "assistant_commentary", detail: bounded(data.text) };
      return;
    default:
      return;
  }
}

export function processActivity(entry: Extract<Entry, { kind: "activity" | "delegation" }>): WorkActivity {
  const identity = { id: entry.id, runId: entry.runId ?? undefined };
  if (entry.kind === "delegation") return { ...identity, ...delegation(entry.value) };
  const value = entry.value;
  return {
    ...identity,
    kind: value.kind === "plan" ? "plan" : "status",
    revision: value.revision,
    ...activityFields(value),
  };
}

function activityEntry(entry: Entry, options: WorkActivitySelectionOptions): WorkActivity | undefined {
  if (entry.kind === "tool") {
    const progress = entry.progress;
    const detail = entry.error || (progress
      ? [progress.message, progress.completed !== undefined && progress.total !== undefined
        ? `${progress.completed} / ${progress.total}` : undefined].filter(Boolean).join(" · ")
      : safeInvocation(entry.input));
    return {
      id: entry.id,
      runId: entry.runId ?? undefined,
      callId: entry.id,
      kind: toolKind(entry.name),
      status: activityStatus(entry.status),
      title: entry.name,
      detail: bounded(detail),
      ...(options.includeOutput && entry.output !== undefined
        ? { output: jsonDetail(entry.output) }
        : {}),
    };
  }
  if (entry.kind === "activity" || entry.kind === "delegation") return processActivity(entry);
  if (entry.kind === "diff") {
    return {
      id: entry.id,
      runId: entry.runId ?? undefined,
      kind: "diff",
      status: "succeeded",
      title: "diff",
      path: entry.value.path,
      detail: entry.value.truncated ? "输出已截断" : undefined,
    };
  }
  if (entry.kind === "terminal") {
    return {
      id: entry.value.callId ?? entry.id,
      runId: entry.runId ?? undefined,
      callId: entry.value.callId,
      terminalId: entry.value.terminalId,
      outputMode: entry.value.mode,
      kind: "terminal",
      // A terminal delta has no completion fact. Keep it neutral until a host
      // emits a tool/run completion event rather than claiming it succeeded.
      status: "unknown",
      title: "terminal",
      ...(options.includeOutput ? { output: bounded(entry.value.text, 65536) } : {}),
      detail: entry.value.truncated ? "输出已截断" : undefined,
    };
  }
  if (entry.kind === "approval") {
    return {
      id: entry.id,
      callId: entry.request.callId,
      runId: entry.runId ?? undefined,
      kind: "approval",
      status: activityStatus(entry.status),
      title: entry.request.title,
      detail: entry.optionId || entry.reason,
    };
  }
  if (entry.kind === "interaction") {
    return {
      id: entry.id,
      runId: entry.runId ?? undefined,
      kind: "status",
      status: activityStatus(entry.status),
      title: entry.request.title,
      detail: entry.reason,
    };
  }
  if (entry.kind === "message" && options.includeCommentary && entry.role === "assistant" && entry.phase === "commentary") {
    return {
      id: entry.id,
      runId: entry.runId ?? undefined,
      kind: "commentary",
      commentaryKind: entry.kind,
      status: activityStatus(entry.status),
      title: "assistant_commentary",
      detail: bounded(entry.text, 4096),
    };
  }
  if (entry.kind === "reasoning" && options.includeReasoning && entry.visibility === "public-summary") {
    return {
      id: entry.id,
      runId: entry.runId ?? undefined,
      kind: "commentary",
      commentaryKind: entry.kind,
      status: activityStatus(entry.status),
      title: "reasoning_summary",
      detail: bounded(entry.text, 4096),
    };
  }
  return;
}

/**
 * Selects the shared, host-authorized activity view from the replay state.
 * This keeps provider names and raw packets out of UI components while making
 * the same activity surface available to Ark, Loom, MRI and other products.
 */
export function workActivitiesForRun(
  state: ConversationState,
  runId?: string | null,
  options: WorkActivitySelectionOptions = {},
): WorkActivity[] {
  const rows = Array.from(state.entries.values())
    .filter(entry => runId == null || entry.runId === runId)
    .map(entry => activityEntry(entry, options))
    .filter((entry): entry is WorkActivity => !!entry);
  return mergeWorkActivities(rows).map(item => {
    const run = item.runId && state.runs.get(item.runId);
    return run ? settleWorkActivity(item, run.status, run.pendingToolCallIds) : item;
  });
}

export function mirroredStep(item: WorkActivity) {
  return item.kind === "status" && item.revision !== undefined && item.steps?.length === 1 &&
    item.steps[0].label === item.title && item.steps[0].status === item.status;
}

function foldable(a: WorkActivity) {
  return a.status === "succeeded"
    && (mirroredStep(a) || (!a.steps?.length &&
      (a.kind === "tool" || a.kind === "command" || a.kind === "terminal")))
    && (a.exitCode === undefined || a.exitCode === 0);
}

function matches(a: WorkActivity, query: string): boolean {
  return [a.title, a.target, a.detail, a.output, a.path, a.file, a.status].some(v => v?.toLowerCase().includes(query))
    || !!a.steps?.some(s => s.label.toLowerCase().includes(query));
}

/**
 * Project complete snapshots in first-observed order. A delayed running snapshot
 * cannot reopen a finished call. New attempts need new IDs. Never fold a plan,
 * commentary, approval, edit, verification, failure or running operation.
 */
export function groupWorkActivities(
  items: readonly WorkActivity[],
  options: GroupWorkOptions = {},
): WorkActivityGroup[] {
  const limit = options.groupThreshold ?? 3;
  const threshold = Number.isSafeInteger(limit) && limit >= 2 ? limit : 3;
  const query = options.query?.trim().toLowerCase();
  const result: WorkActivityGroup[] = [];
  let pending: WorkActivity[] = [];
  function flush() {
    if (!pending.length) return;
    if (pending.length < threshold) {
      for (const item of pending) result.push({ key: activityKey(item), type: "item", item });
    } else {
      const counts = new Map<string, number>();
      for (const item of pending) counts.set(item.title, (counts.get(item.title) ?? 0) + 1);
      result.push({
        key: "group:" + activityKey(pending[0]),
        type: "group",
        items: pending,
        counts: Array.from(counts, ([title, count]) => ({ title, count })),
      });
    }
    pending = [];
  }
  for (const item of mergeWorkActivities(items)) {
    if (!query && foldable(item)) {
      const first = pending[0];
      if (first && (first.runId !== item.runId || first.groupKey !== item.groupKey)) flush();
      pending.push(item);
    } else {
      flush();
      if (!query || matches(item, query)) result.push({ key: activityKey(item), type: "item", item });
    }
  }
  flush();
  return result;
}
