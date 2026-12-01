// Called by an authorized host while it commits an Ark outbox record to a session journal.
import { validatedDraft } from "./kernel.js";
import type { DraftEvent } from "../core/types.js";
type RecordValue = Readonly<Record<string, unknown>>;
function record(value: unknown): RecordValue {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw Error("Expected an Ark record");
  return value as RecordValue;
}
export interface ArkContext {
  runId: string | null;
  sourceSequence: number;
  originRunId?: string | null;
  runOutcome?: "ended" | "succeeded" | "failed" | "cancelled" | "interrupted";
}
export function projectArk(
  type: string,
  payload: RecordValue,
  { runId, sourceSequence, originRunId = runId, runOutcome }: ArkContext,
): DraftEvent[] {
  switch (type) {
    case "run.started":
      return [validatedDraft(runId, "run.started", { agentId: payload.botId })];
    case "run.ended": {
      const status = runOutcome ?? payload.outcome ?? "ended";
      if (
        typeof status !== "string" ||
        !["ended", "succeeded", "failed", "cancelled", "interrupted"].includes(
          status,
        )
      )
        throw Error("Invalid Ark run outcome");
      return [validatedDraft(runId, "run.status", { status })];
    }
    case "message.delta":
      return [
        validatedDraft(runId, "message.snapshot", {
          messageId: payload.messageId,
          role: payload.role,
          text: payload.content,
        }),
      ];
    case "message.committed": {
      const message = record(payload.message);
      return [
        validatedDraft(runId, "message.completed", {
          messageId: message.id,
          role: message.role,
          text: message.content,
        }),
      ];
    }
    case "artifact.version.ready": {
      const artifact = record(payload.artifact);
      return [
        validatedDraft(runId, "artifact.saved", {
          artifactId: artifact.id,
          version: artifact.currentVersion,
          title: artifact.name,
          mediaType: artifact.mimeType,
          ...(artifact.jobId ? { taskId: artifact.jobId } : {}),
        }),
      ];
    }
    case "job.created":
    case "job.ended":
    case "job.command.accepted":
    case "job.command.applied":
    case "job.updated": {
      const job = record(payload.job),
        created = type === "job.created";
      const data = {
        taskId: job.id,
        title: job.title,
        status: job.status,
        summary: job.progress,
        revision: sourceSequence,
        requestedRevision: job.revision,
        appliedRevision: job.appliedRevision,
      };
      return [
        validatedDraft(
          created ? originRunId : null,
          created ? "task.linked" : "task.updated",
          created
            ? {
                ...data,
                ...(originRunId == null ? {} : { originRunId }),
                originMessageId: "accepted:" + job.id,
              }
            : data,
        ),
      ];
    }
    default:
      return [];
  }
}
