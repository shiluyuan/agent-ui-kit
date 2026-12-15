import type { Entry } from "./types.js";

export type ToolCardEntry = Extract<Entry, { kind: "tool" }>;
export type ToolCardKind = "table" | "chart" | "file" | "web" | "custom";
export interface ToolCardRegistry {
  lookup(name: string): ToolCardKind | undefined;
}

/** Only trusted host configuration may select a renderer. */
export function createToolCardRegistry(
  tools: Readonly<Record<string, ToolCardKind>>,
): ToolCardRegistry {
  const snapshot = new Map(Object.entries(tools));
  for (const [name, kind] of snapshot) {
    if (!name.trim() || !["table", "chart", "file", "web", "custom"].includes(kind))
      throw new TypeError("Invalid tool card registration");
  }
  return Object.freeze({ lookup: (name: string) => snapshot.get(name) });
}

export interface ToolResourceRequest {
  sessionId: string;
  runId: string | null;
  callId: string;
  tool: string;
  kind: "file" | "web";
  resourceId: string;
  version?: number;
}
export interface ToolCardOptions {
  entry: ToolCardEntry;
  sessionId: string;
  registry: ToolCardRegistry;
  openResource?: (request: ToolResourceRequest) => void | Promise<void>;
  labels?: Partial<typeof toolCardLabels>;
}
export const toolCardLabels = {
  previous: "Previous",
  next: "Next",
  openFailed: "Unable to open this resource.",
  empty: "No rows",
  file: "File",
  web: "Web page",
};

type Cell = string | number | boolean | null;
export interface ToolTable {
  kind: "table";
  title?: string;
  columns: string[];
  rows: Cell[][];
}
export type ToolCard =
  | ToolTable
  | { kind: "chart"; title?: string; points: { label: string; value: number; width: string }[] }
  | { kind: "file" | "web"; title: string; request: ToolResourceRequest }
  | { kind: "custom" }
  | { kind: "text" };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function label(value: unknown): value is string {
  return typeof value === "string" && value.length <= 160 && !!value.trim();
}
function cell(value: unknown): value is Cell {
  return value === null || typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value)) ||
    (typeof value === "string" && value.length <= 512);
}
function dense<T>(list: unknown, limit: number, valid: (item: unknown) => item is T): list is T[] {
  if (!Array.isArray(list) || list.length > limit) return false;
  for (const item of list) if (!valid(item)) return false;
  return true;
}

/** Project only supported fields. Never pass arbitrary output into DOM props or resource actions. */
export function resolveToolCard({ entry, sessionId, registry }: ToolCardOptions): ToolCard {
  const fallback = { kind: "text" } as const;
  if (entry.status !== "succeeded" || entry.output === undefined) return fallback;
  const kind = registry.lookup(entry.name);
  if (kind === "custom") return { kind };
  const data = entry.output;
  if (!kind || !record(data)) return fallback;
  const { title } = data;
  if (title !== undefined && !label(title)) return fallback;
  if (kind === "table") {
    const { columns, rows } = data;
    if (!dense(columns, 16, label) || !columns.length ||
        new Set(columns).size !== columns.length ||
        !dense(rows, 500, (row): row is Cell[] =>
          dense(row, columns.length, cell) && row.length === columns.length))
      return fallback;
    return { kind, title, columns, rows };
  }
  if (kind === "chart") {
    const { points } = data;
    if (!dense(points, 48, (point): point is { label: string; value: number } =>
      record(point) && label(point.label) && Number.isFinite(point.value)) || !points.length)
      return fallback;
    const max = Math.max(...points.map(({ value }) => Math.abs(value))) || 1;
    return {
      kind, title,
      points: points.map(({ label, value }) => ({
        label, value, width: (Math.abs(value) / max) * 100 + "%",
      })),
    };
  }
  const { resourceId, version } = data;
  if ((kind !== "file" && kind !== "web") || !sessionId.trim() || !label(title) ||
      typeof resourceId !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,255}$/.test(resourceId) ||
      (version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1)))
    return fallback;
  return {
    kind, title,
    request: {
      sessionId, runId: entry.runId, callId: entry.id, tool: entry.name, kind, resourceId,
      ...(version === undefined ? {} : { version }),
    },
  };
}

/** Limit traversal before serialization, including cyclic inputs from host adapters. */
export function toolCardText(value: unknown): string {
  const clip = (s: string, limit: number) => s.length <= limit ? s : s.slice(0, limit - 1) + "…";
  if (typeof value === "string") return clip(value, 4096);
  let budget = 128;
  function preview(v: unknown, depth: number): unknown {
    if (--budget < 0 || depth > 5) return "…";
    if (typeof v === "string") return clip(v, 512);
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      while (out.length < v.length && out.length < 16 && budget > 0)
        out.push(preview(v[out.length], depth + 1));
      if (out.length < v.length) out.push("…");
      return out;
    }
    if (record(v)) {
      const out: Record<string, unknown> = Object.create(null);
      let count = 0;
      for (const key in v) {
        if (!Object.hasOwn(v, key)) continue;
        if (++count > 16 || budget <= 0) { out["…"] = "…"; break; }
        out[clip(key, 128)] = preview(v[key], depth + 1);
      }
      return out;
    }
    return v === undefined ? "" : cell(v) ? v : "…";
  }
  try {
    return clip(JSON.stringify(preview(value, 0), null, 2), 4096);
  } catch {
    return "…";
  }
}

export interface ToolTableView {
  page: number;
  column?: number;
  direction?: "ascending" | "descending";
}
export function sortToolTable(view: ToolTableView, column: number): ToolTableView {
  const descending = view.column === column && view.direction === "ascending";
  return { page: 0, column, direction: descending ? "descending" : "ascending" };
}

export function toolTablePage(table: ToolTable, view: ToolTableView) {
  const pages = Math.max(1, Math.ceil(table.rows.length / 10));
  const page = Math.max(0, Math.min(view.page, pages - 1));
  const { column, direction } = view;
  const rows = column === undefined ? table.rows : [...table.rows].sort((a, b) => {
    const x = a[column], y = b[column];
    if (x === y) return 0;
    if (x === null || y === null) return x === null ? 1 : -1;
    // Keep heterogeneous columns transitive and deterministic across SSR and clients.
    const delta = typeof x !== typeof y ? (typeof x < typeof y ? -1 : 1)
      : x < y ? -1 : 1;
    return direction === "descending" ? -delta : delta;
  });
  return { page, pages, rows: rows.slice(page * 10, page * 10 + 10) };
}
