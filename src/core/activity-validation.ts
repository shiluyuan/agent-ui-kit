import { uiEventProfiles } from "./product-profile.js";
import type { WorkActivity, WorkActivityStatus } from "./activity-stream.js";

const kinds = new Set<string>([
  "commentary", "plan", "tool", "terminal", "diff", "test",
  "file", "command", "approval", "status", "delegation",
] satisfies WorkActivity["kind"][]);
const statuses = new Set<string>([
  "pending", "running", "succeeded", "failed", "denied", "unknown", "blocked",
  "cancelled", "interrupted", "skipped", "ended",
] satisfies WorkActivityStatus[]);
const events = new Set<string>(uiEventProfiles.all);
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const status = (v: unknown) => typeof v === "string" && statuses.has(v);
const integer = (v: unknown, min: number) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min;

/** Structural guard for authorized snapshots. Does not redact or authorize fields. */
export function isWorkActivity(value: unknown): value is WorkActivity {
  if (!record(value) || !id(value.id) || typeof value.title !== "string" ||
      typeof value.kind !== "string" || !kinds.has(value.kind) || !status(value.status))
    return false;
  for (const key of ["runId", "callId", "terminalId"])
    if (value[key] !== undefined && !id(value[key])) return false;
  for (const key of ["groupKey", "target", "detail", "output", "path", "file"])
    if (value[key] !== undefined && typeof value[key] !== "string") return false;
  for (const key of ["revision", "baseRevision", "sequence", "total", "attempt"])
    if (value[key] !== undefined && !integer(value[key], 1)) return false;
  for (const key of ["added", "removed", "completed"])
    if (value[key] !== undefined && !integer(value[key], 0)) return false;
  if (value.baseRevision !== undefined &&
      (typeof value.revision !== "number" || value.revision <= Number(value.baseRevision))) return false;
  if (value.createdAt !== undefined &&
      (typeof value.createdAt !== "string" || !Number.isFinite(Date.parse(value.createdAt)))) return false;
  if (value.durationMs !== undefined &&
      (typeof value.durationMs !== "number" || !Number.isFinite(value.durationMs) || value.durationMs < 0))
    return false;
  if (value.exitCode !== undefined && !Number.isSafeInteger(value.exitCode)) return false;
  if (value.eventType !== undefined &&
      (typeof value.eventType !== "string" || !events.has(value.eventType))) return false;
  if (value.delegationPhase !== undefined && value.delegationPhase !== "started" &&
      value.delegationPhase !== "updated" && value.delegationPhase !== "ended") return false;
  if (value.commentaryKind !== undefined && value.commentaryKind !== "message" && value.commentaryKind !== "reasoning")
    return false;
  if (value.outputMode !== undefined && value.outputMode !== "delta" && value.outputMode !== "snapshot")
    return false;
  return value.steps === undefined || (Array.isArray(value.steps) &&
    value.steps.every(step => record(step) && typeof step.label === "string" && status(step.status)));
}
