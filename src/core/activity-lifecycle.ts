import { isClosed, type RunStatus } from "./types.js";
import type { WorkActivity, WorkActivityStatus } from "./activity-stream.js";

/** Request IDs and call IDs belong to different namespaces, even when equal. */
export function activityKey(item: WorkActivity) {
  const family = item.kind === "approval" || item.kind === "delegation" ? item.kind
    : item.kind === "commentary" && item.commentaryKind === "reasoning" ? "reasoning"
    : item.revision !== undefined || item.kind === "plan" ? "activity"
    : item.kind === "status" ? "status"
    : item.kind === "terminal" && !item.callId ? "terminal"
    : item.kind === "diff" || item.kind === "commentary" ? item.kind
    : "call";
  return JSON.stringify([item.runId, family, item.id]);
}

const live = (item: WorkActivity) => item.status === "pending" || item.status === "running";

/** Derive display state without changing the last source revision. */
export function settleWorkActivity(
  item: WorkActivity,
  status?: RunStatus,
  pendingToolCallIds: readonly string[] = [],
): WorkActivity {
  // A child has its own lifecycle, even if its parent has already returned.
  if (!isClosed(status) || item.kind === "delegation") return item;
  const activity = item.kind === "plan" || item.revision !== undefined;
  const fallback: WorkActivityStatus =
    status === "interrupted" || status === "failed" || status === "cancelled" ? status : "ended";
  let result = item.status;
  if (live(item)) {
    if (activity) {
      const completed = item.kind === "plan" && item.steps?.length &&
        item.steps.every(step => step.status === "succeeded") &&
        (item.total === undefined || item.completed === undefined || item.completed === item.total);
      result = status === "succeeded" && completed ? "succeeded" : fallback;
    } else if (item.kind === "commentary") result = "interrupted";
    else if (item.kind === "approval" || item.kind === "status") result = "failed";
    else if (!pendingToolCallIds.includes(item.callId ?? item.id)) result = "unknown";
  }
  const steps = item.steps?.some(step => step.status === "running" || step.status === "pending")
    ? item.steps.map(step => step.status === "running" || step.status === "pending"
        ? { ...step, status: fallback } : step)
    : item.steps;
  if (result === item.status && steps === item.steps) return item;
  return { ...item, status: result, ...(steps && { steps }) };
}

/** Apply once to merged snapshots for display. Keep the original rows for later replay. */
export function settleWorkActivities(
  items: readonly WorkActivity[],
  runId: string | undefined,
  status: RunStatus,
  pendingToolCallIds: readonly string[] = [],
): WorkActivity[] {
  return items.map(item => item.runId === runId
    ? settleWorkActivity(item, status, pendingToolCallIds)
    : item);
}

function updateActivity(previous: WorkActivity, next: WorkActivity): WorkActivity {
  // A full snapshot can replace an older baseline. Never splice a patch
  // onto a different revision or carry stale optional fields across snapshots.
  if (next.revision! <= (previous.revision ?? 0)) return previous;
  if (next.baseRevision === undefined) return next;
  if (previous.revision !== next.baseRevision) return previous;
  const completed = next.completed ?? previous.completed;
  const total = next.total ?? previous.total;
  return {
    ...previous,
    revision: next.revision,
    eventType: next.eventType,
    sequence: next.sequence,
    createdAt: next.createdAt,
    title: next.title || previous.title,
    status: next.status === "unknown" ? previous.status : next.status,
    detail: next.detail ?? previous.detail,
    steps: next.steps ?? previous.steps,
    completed, total,
    target: completed !== undefined && total !== undefined
      ? String(completed) + " / " + total : undefined,
  };
}

function terminalOutput(previous: WorkActivity, next: WorkActivity) {
  if (next.outputMode !== "delta" || previous.terminalId !== next.terminalId ||
      previous.output === undefined || next.output === undefined) return next.output;
  const output = previous.output + next.output;
  // Match the replay reducer's bounded UTF-16 tail without splitting an emoji.
  let start = Math.max(0, output.length - 65536);
  if (start && output.charCodeAt(start) >= 0xdc00 && output.charCodeAt(start) <= 0xdfff) start++;
  return output.slice(start);
}

function mergeUpdate(previous: WorkActivity, next: WorkActivity): WorkActivity {
  if (previous.sequence !== undefined && next.sequence !== undefined &&
      next.sequence <= previous.sequence) return previous;
  if (next.kind === "delegation") {
    const attempt = (next.attempt ?? 1) - (previous.attempt ?? 1);
    if (attempt > 0) return next;
    if (attempt < 0 || (previous.revision && (next.revision ?? 0) <= previous.revision))
      return previous;
    const closed = previous.delegationPhase === "ended" ||
      (!live(previous) && previous.status !== "unknown");
    if (closed && (live(next) || next.status === "unknown" || next.status === "ended")) return previous;
    return { ...next, title: next.title === "delegation" ? previous.title : next.title };
  }
  if (next.revision !== undefined) return updateActivity(previous, next);

  if (next.kind === "terminal") {
    const output = terminalOutput(previous, next);
    if (previous.kind === "terminal") return { ...next, output };
    // Terminal data provides evidence, never authority over a tool result.
    return {
      ...previous,
      sequence: next.sequence ?? previous.sequence,
      terminalId: next.terminalId,
      outputMode: next.outputMode,
      output,
      detail: previous.detail ?? next.detail,
    };
  }
  if (!live(previous) && (previous.status !== "unknown" ||
      previous.eventType === "tool.completed") && live(next)) return previous;

  if (next.kind === "commentary") {
    if (next.eventType !== "message.delta" && next.eventType !== "reasoning.delta")
      return next; // Final text replaces accumulated deltas, even when withdrawn.
    const text = (previous.detail ?? "") + (next.detail ?? "");
    return { ...next, detail: text.length > 4096 ? text.slice(0, 4095) + "…" : text };
  }

  const keepTitle = previous.kind !== "terminal" &&
    (next.title === next.eventType || next.eventType === "approval.resolved" ||
      next.eventType === "approval.expired" || next.eventType === "interaction.answered" ||
      next.eventType === "interaction.expired");
  return {
    ...next,
    ...(keepTitle ? { kind: previous.kind, title: previous.title } : {}),
    callId: next.callId ?? previous.callId,
    terminalId: next.terminalId ?? previous.terminalId,
    outputMode: next.outputMode ?? previous.outputMode,
    output: next.output ?? previous.output,
    detail: next.detail ?? previous.detail,
    target: next.target ?? previous.target,
    path: next.path ?? previous.path,
    file: next.file ?? previous.file,
    durationMs: next.durationMs ?? previous.durationMs,
    exitCode: next.exitCode ?? previous.exitCode,
  };
}

/**
 * Merge a replay baseline and its live updates without grouping for display.
 * Rows retain first-observed order. Within each row, sequenced events are
 * processed in source order. Unresolved deltas require a fresh host baseline.
 */
export function mergeWorkActivities(items: readonly WorkActivity[]): WorkActivity[] {
  const histories = new Map<string, WorkActivity[]>();
  for (const item of items) {
    const key = activityKey(item);
    const history = histories.get(key);
    if (history) history.push(item);
    else histories.set(key, [item]);
  }
  const snapshots: WorkActivity[] = [];
  for (const history of histories.values()) {
    if (history.length > 1 && history.every(item => item.sequence !== undefined))
      history.sort((a, b) => a.sequence! - b.sequence!);
    let current: WorkActivity | undefined;
    for (const next of history) {
      if (current) current = mergeUpdate(current, next);
      else if (next.baseRevision === undefined) current = next;
    }
    if (current) snapshots.push(current);
  }
  return snapshots;
}
