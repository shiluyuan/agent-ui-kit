import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./kernel.js";

type Fields = Readonly<Record<string, unknown>>;
function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {};
}

/** Call after store.get/visible in the authorized session. */
export function projectLoomArtifact(
  record: {
    kind: string;
    organizationId: string;
    id: string;
    version: number;
    data: Fields;
  },
  context: { organizationId: string; runId: string | null },
): DraftEvent[] {
  if (
    record.kind !== "artifact" ||
    record.organizationId !== context.organizationId
  )
    return [];
  const d = record.data;
  return [
    validatedDraft(context.runId, "artifact.saved", {
      artifactId: record.id,
      version: record.version,
      title: d.name,
      mediaType: d.mimeType,
      ...(d.taskId ? { taskId: d.taskId } : {}),
    }),
  ];
}

/** Receives the decoded payload of a Loom daemon outbox event. Raw result items are private. */
export function projectLoomTool(
  type: string,
  payload: Fields,
  context: { runId: string; publicInput?: unknown; publicOutput?: unknown },
): DraftEvent[] {
  if (type !== "tool.started" && type !== "tool.completed") return [];
  const callId = payload.toolCallId;
  if (typeof callId !== "string" || !callId) return [];
  const item = fields(type === "tool.started" ? payload.input : payload.result);
  const name = typeof payload.name === "string" ? payload.name : item.type;
  if (name === "reasoning" || item.type === "reasoning") {
    if (type === "tool.started" || !Array.isArray(item.summary)) return [];
    const text = item.summary
      .flatMap((part) => {
        if (typeof part === "string") return [part];
        const data = fields(part);
        return data.type === "summary_text" && typeof data.text === "string"
          ? [data.text]
          : [];
      })
      .join("\n\n");
    return text
      ? [
          validatedDraft(context.runId, "reasoning.completed", {
            messageId: callId,
            text,
            visibility: "public-summary",
          }),
        ]
      : [];
  }
  if (type === "tool.started")
    return [
      validatedDraft(context.runId, type, {
        callId,
        name,
        ...(context.publicInput !== undefined
          ? { input: context.publicInput }
          : {}),
      }),
    ];
  const status = outcomes.get(payload.status) ?? "unknown";
  return [
    validatedDraft(context.runId, type, {
      callId,
      ...(typeof name === "string" ? { name } : {}),
      status,
      ...(context.publicOutput !== undefined
        ? { output: context.publicOutput }
        : {}),
    }),
  ];
}
const outcomes = new Map<unknown, string>([
  ["completed", "succeeded"],
  ["succeeded", "succeeded"],
  ["failed", "failed"],
  ["declined", "denied"],
  ["denied", "denied"],
  ["cancelled", "cancelled"],
  ["canceled", "cancelled"],
]);
