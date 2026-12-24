/** A public, host-authorized snapshot of an operation. Never pass provider packets here. */
export interface WorkActivity {
  /** Stable for every update to this operation, distinct for each new attempt. */
  id: string;
  runId?: string;
  /** Extra folding boundary, e.g. the current phase of a plan. */
  groupKey?: string;
  kind: "commentary" | "plan" | "tool" | "terminal" | "diff" | "test" |
    "file" | "command" | "approval" | "status";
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
  | "pending" | "running" | "succeeded" | "failed" | "denied" | "unknown" | "blocked" | "cancelled";

export type WorkActivityGroup =
  | { key: string; type: "item"; item: WorkActivity }
  | { key: string; type: "group"; items: readonly WorkActivity[]; counts: readonly { title: string; count: number }[] };

export interface GroupWorkOptions {
  groupThreshold?: number;
  query?: string;
}

const identity = (a: WorkActivity) => JSON.stringify([a.runId, a.id]);
const live = (a: WorkActivity) => a.status === "pending" || a.status === "running";

function foldable(a: WorkActivity) {
  return a.status === "succeeded"
    && (a.kind === "tool" || a.kind === "command" || a.kind === "terminal")
    && !a.steps?.length && (a.exitCode === undefined || a.exitCode === 0);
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
  const latest = new Map<string, WorkActivity>();
  for (const item of items) {
    const key = identity(item);
    const prev = latest.get(key);
    if (prev && !live(prev) && prev.status !== "unknown" && live(item)) continue;
    latest.set(key, item);
  }

  const result: WorkActivityGroup[] = [];
  let pending: WorkActivity[] = [];
  function flush() {
    if (!pending.length) return;
    if (pending.length < threshold) {
      for (const item of pending) result.push({ key: identity(item), type: "item", item });
    } else {
      const counts = new Map<string, number>();
      for (const item of pending) counts.set(item.title, (counts.get(item.title) ?? 0) + 1);
      result.push({
        key: "group:" + identity(pending[0]),
        type: "group",
        items: pending,
        counts: Array.from(counts, ([title, count]) => ({ title, count })),
      });
    }
    pending = [];
  }
  for (const [key, item] of latest) {
    if (!query && foldable(item)) {
      const first = pending[0];
      if (first && (first.runId !== item.runId || first.groupKey !== item.groupKey)) flush();
      pending.push(item);
    } else {
      flush();
      if (!query || matches(item, query)) result.push({ key, type: "item", item });
    }
  }
  flush();
  return result;
}
