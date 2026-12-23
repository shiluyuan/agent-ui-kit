import type { DraftEvent, Payload } from "./types.js";
import { parseAgentEvent } from "./validation.js";

function validatedDraft(
  runId: string | null,
  type: string,
  data: unknown,
): DraftEvent {
  const e = parseAgentEvent({
    version: 1,
    id: "draft",
    sequence: 1,
    sessionId: "draft",
    runId,
    createdAt: "2000-01-01T00:00:00Z",
    type,
    data,
  });
  return { type: e.type, data: e.data, runId: e.runId } as DraftEvent;
}

export type TaskStatus = Payload<"task.updated">["status"];
export type TaskStatusInput =
  | TaskStatus
  | "pending"
  | "completed"
  | "complete"
  | "success"
  | "error"
  | "failed"
  | "canceled";

const statuses = new Set<TaskStatus>([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
  "waiting_input",
  "cancelling",
]);

/** Normalize product task states without exposing product-specific vocabulary. */
export function normalizeTaskStatus(value: unknown): TaskStatus | undefined {
  if (typeof value !== "string") return;
  if (statuses.has(value as TaskStatus)) return value as TaskStatus;
  switch (value) {
    case "pending":
      return "queued";
    case "completed":
    case "complete":
    case "success":
      return "succeeded";
    case "error":
      return "failed";
    case "canceled":
      return "cancelled";
    default:
      return;
  }
}

export interface TaskSnapshot {
  taskId: string;
  title: string;
  status: TaskStatusInput;
  revision: number;
  summary?: string;
  currentRunId?: string;
  requestedRevision?: number;
  appliedRevision?: number;
}

export interface TaskProjectionContext {
  runId: string | null;
  linked?: boolean;
  originRunId?: string;
  originMessageId?: string;
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 512;
}
function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function optionalRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Project an authorized task snapshot into the shared UI event contract. */
export function projectTaskSnapshot(
  task: TaskSnapshot,
  context: TaskProjectionContext,
): DraftEvent[] {
  const status = normalizeTaskStatus(task.status);
  if (
    !text(task.taskId) ||
    !text(task.title) ||
    !revision(task.revision) ||
    !status
  )
    return [];
  if (
    !context.linked &&
    !text(context.originRunId) &&
    !text(context.originMessageId)
  )
    throw Error("Missing task origin");
  const linked = context.linked === true;
  const originRunId = linked ? undefined : context.originRunId;
  const originMessageId = linked ? undefined : context.originMessageId;
  const data = {
    taskId: task.taskId,
    title: task.title,
    revision: task.revision,
    status,
    ...(text(task.summary) && { summary: task.summary }),
    ...(text(task.currentRunId) && { currentRunId: task.currentRunId }),
    ...(optionalRevision(task.requestedRevision) && {
      requestedRevision: task.requestedRevision,
    }),
    ...(optionalRevision(task.appliedRevision) && {
      appliedRevision: task.appliedRevision,
    }),
    ...(originRunId && { originRunId }),
    ...(originMessageId && { originMessageId }),
  };
  return [
    validatedDraft(
      linked ? null : (originRunId ?? null),
      linked ? "task.updated" : "task.linked",
      data,
    ),
  ];
}
