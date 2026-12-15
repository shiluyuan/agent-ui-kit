import { createCheckpoint, restoreCheckpoint, type ConversationCheckpoint } from "./checkpoint.js";
import { identity } from "./entry-reducer.js";
import { assertFullHistory, partialHistory } from "./history-window.js";
import { applyEvents } from "./reducer.js";
import { isClosed, ResyncRequired, type ConversationState, type Entry, type Run } from "./types.js";

export interface HistoryCursor {
  sessionId: string;
  through: number;
  beforeKey: string;
}
export interface HistoryPageOptions {
  /** Number of consecutive entries, before display filters and grouping. */
  limit?: number;
  before?: HistoryCursor;
  /** Jump to a page containing this exact entry key. */
  aroundKey?: string;
}
interface HistoryRange {
  start: number;
  total: number;
  /** Keys in the requested range, excluding additional context. */
  keys: string[];
}

// Intentionally incompatible with a durable ConversationCheckpoint.
export interface HistoryPage extends HistoryRange {
  version: 1;
  sessionId: string;
  through: number;
  basis: ConversationCheckpoint["rows"];
}
export interface HistoryView extends HistoryRange {
  state: ConversationState & { readonly partialHistory: true };
  earlier?: HistoryCursor;
  hasLater: boolean;
}

function active(e: Entry) {
  switch (e.kind) {
    case "approval":
    case "interaction":
      return e.status === "pending";
    case "message":
    case "reasoning":
      return e.status === "streaming";
    case "tool":
      return ["preparing", "ready", "running"].includes(e.status);
    case "activity":
    case "task":
      return ["queued", "running", "waiting_input", "cancelling"].includes(e.value.status);
    case "delegation":
      return e.value.phase !== "ended" &&
        (!e.value.status || ["pending", "running"].includes(e.value.status));
    default:
      return false;
  }
}

/** Build once on the host for an immutable, authorized conversation revision. */
export function createHistoryIndex(state: ConversationState) {
  assertFullHistory(state);
  const { sessionId, sequence: through } = state;
  const keys: string[] = [];
  const positions = new Map<string, number>();
  const pinned: string[] = [];
  const origins = new Map<string, string>();
  const children = new Map<string, string[]>();
  const runOrder = new Map<string, number>();
  const open: string[] = [];
  let latestRun: string | undefined;
  for (const run of state.runs.values()) {
    runOrder.set(run.id, runOrder.size);
    latestRun = run.id;
    if (!isClosed(run.status)) open.push(run.id);
  }
  for (const e of state.entries.values()) {
    positions.set(e.key, keys.length);
    keys.push(e.key);
    if (active(e)) pinned.push(e.key);
    if (e.kind !== "task" || !e.value.originMessageId) continue;
    const id = e.value.originMessageId;
    const origin = state.entries.get(identity("message", e.value.originRunId ?? null, id))
      ?? state.entries.get(identity("message", null, id));
    if (!origin) continue;
    origins.set(e.key, origin.key);
    const group = children.get(origin.key) ?? [];
    group.push(e.key);
    children.set(origin.key, group);
  }

  function locate(key: string) {
    const index = positions.get(key);
    if (index === undefined) throw new ResyncRequired("Unknown history key");
    return index;
  }

  function page({ limit = 50, before, aroundKey }: HistoryPageOptions = {}): HistoryPage {
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new RangeError("Invalid history page size");
    let end = keys.length;
    if (before !== undefined) {
      if (before?.sessionId !== sessionId || before.through !== through || aroundKey !== undefined)
        throw new ResyncRequired("Incompatible history cursor");
      end = locate(before.beforeKey);
      if (!end) throw new ResyncRequired("No earlier history");
    } else if (aroundKey !== undefined) {
      end = Math.min(end, Math.max(limit, locate(aroundKey) + Math.ceil(limit / 2)));
    }
    const start = Math.max(0, end - limit);
    const range = keys.slice(start, end);
    const selected = new Set([...range, ...pinned]);
    // Keep an origin and its task cards together even across a page boundary.
    for (const key of selected) {
      const origin = origins.get(key);
      if (origin) selected.add(origin);
      for (const child of children.get(key) ?? []) selected.add(child);
    }
    const entries = new Map<string, Entry>();
    const linked = new Map<string, Run>();
    function includeRun(id?: string | null) {
      while (id && !linked.has(id)) {
        const run = state.runs.get(id);
        if (!run) return;
        linked.set(id, run);
        id = run.meta.parentRunId;
      }
    }
    for (const id of open) includeRun(id);
    // Flow presentation depends on the latest run, even when it has no entries.
    includeRun(latestRun);
    for (const key of [...selected].sort((a, b) => locate(a) - locate(b))) {
      const entry = state.entries.get(key)!;
      entries.set(key, entry);
      includeRun(entry.runId);
      if (entry.kind === "task") includeRun(entry.value.currentRunId);
    }
    // A parent may arrive after its child. Retain the source order.
    const runs = new Map([...linked].sort(([a], [b]) => runOrder.get(a)! - runOrder.get(b)!));
    // Never ship unrelated recent event bodies. Resume strictly after through.
    const { rows: basis } = createCheckpoint({ ...state, entries, runs, seen: new Map() });
    return { version: 1, sessionId, through, start, total: keys.length, keys: range, basis };
  }
  return { page };
}

/** Reject stale responses before replacing a rendered window. */
export function restoreHistoryPage(sessionId: string, value: unknown, minimumThrough = 0): HistoryView {
  const p = value as HistoryPage;
  if (p?.version !== 1 || p.sessionId !== sessionId ||
      !Number.isSafeInteger(minimumThrough) || minimumThrough < 0 || p.through < minimumThrough ||
      !Number.isSafeInteger(p.start) || p.start < 0 || !Number.isSafeInteger(p.total) ||
      !Array.isArray(p.keys) || (!p.keys.length && p.total !== 0) ||
      p.start + p.keys.length > p.total)
    throw new ResyncRequired("Invalid or stale history page");
  const baseline = restoreCheckpoint(sessionId, {
    version: 1, sessionId, through: p.through, rows: p.basis, recent: [],
  });
  const { start, total, keys } = p;
  let index = 0;
  for (const key of baseline.entries.keys()) if (keys[index] === key) index++;
  if (index !== keys.length || baseline.entries.size > total)
    throw new ResyncRequired("Inconsistent history page");
  const state = { ...baseline, [partialHistory]: true as const };
  return {
    state, start, total, keys: [...keys], hasLater: start + keys.length < total,
    earlier: start ? { sessionId, through: p.through, beforeKey: keys[0] } : undefined,
  };
}

/**
 * Apply ordered, host-validated updates to loaded entities only. New identities
 * or missing prefixes require a fresh window from the full host projection.
 */
export function applyHistoryEvents(
  view: HistoryView,
  batch: { after: number; events: readonly unknown[] },
): HistoryView {
  if (view.state[partialHistory] !== true || batch.after !== view.state.sequence)
    throw new ResyncRequired("History page cursor mismatch");
  const { [partialHistory]: _, ...baseline } = view.state;
  const next = applyEvents(baseline, batch.events);
  // The reducer is append-only with respect to entity and run identities.
  if (next.entries.size !== baseline.entries.size || next.runs.size !== baseline.runs.size)
    throw new ResyncRequired("Update outside the loaded history page");
  if (next === baseline) return view;
  const state = { ...next, [partialHistory]: true as const };
  const earlier = view.earlier && { ...view.earlier, through: next.sequence };
  return { ...view, state, earlier };
}
