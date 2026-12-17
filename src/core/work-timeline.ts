import type { WorkRow, WorkStep } from "./work-details.js";

export interface WorkTiming {
  /** Canonical UTC instant and a short, locale-independent display label. */
  start: string;
  clock: string;
  offset: number;
  width: number;
  live: boolean;
}

/** Project measured intervals in wall-clock order, leaving the host list
 * unchanged. Do not invent times for historical steps or paused jobs. */
export function workTimeline(
  steps: readonly WorkStep[],
  rows: readonly WorkRow[],
  nowMs?: number,
  clock?: Intl.DateTimeFormat,
): WorkRow[] {
  if (steps.length > 48 || steps.length !== rows.length) return [];
  if (new Set(rows.map(r => r.id)).size !== rows.length) return [];
  const stamps = steps.flatMap((step, index) => {
    if (step.id !== rows[index].id) return [];
    const start = step.startedAt;
    if (!start || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(start)) return [];
    const at = Date.parse(start);
    if (!Number.isFinite(at) || new Date(at).toISOString() !== start) return [];
    const active = step.status === "running";
    const end = active ? nowMs : at + (step.durationMs ?? NaN);
    const measured = end !== undefined && end >= at && Number.isFinite(end) && end <= Number.MAX_SAFE_INTEGER;
    return [{ row: rows[index], start, at, end: measured ? end : at, live: active && measured }];
  });
  if (!stamps.length) return [];
  stamps.sort((a,b) => a.at - b.at);
  const first = stamps[0].at;
  const span = Math.max(1, ...stamps.map(({ end }) => end - first));
  return stamps.map(({ row, at, start, end, live }) => ({
    ...row,
    timing: {
      start, clock: clock?.format(at) ?? start.slice(11,19), live,
      offset: 100 * (at - first) / span, width: 100 * (end - at) / span,
    },
  }));
}
