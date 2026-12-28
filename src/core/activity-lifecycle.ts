import type { WorkActivity } from "./activity-stream.js";

/** Request IDs and call IDs belong to different namespaces, even when equal. */
export function activityKey(item: WorkActivity) {
  const family = item.kind === "approval" ? "approval"
    : item.revision !== undefined || item.kind === "plan" ? "activity"
    : item.kind === "status" ? "status"
    : item.kind === "terminal" && !item.callId ? "terminal"
    : item.kind === "diff" || item.kind === "commentary" ? item.kind
    : "call";
  return JSON.stringify([item.runId, family, item.id]);
}

const live = (item: WorkActivity) => item.status === "pending" || item.status === "running";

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
  if (!live(previous) && previous.status !== "unknown" && live(next)) return previous;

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
