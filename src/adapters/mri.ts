import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./kernel.js";

type Fields = Readonly<Record<string, unknown>>;
function fields(v: unknown): Fields {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Fields)
    : {};
}
function publicToolValue(payload: Fields) {
  return payload.truncated === true
    ? { text: payload.text, truncated: true }
    : payload.text;
}
export interface MriContext {
  projectId: string;
  sessionId: string;
  turnId: string;
  runId: string;
  includeToolDetails?: boolean;
  artifactVersion?: number;
}

/** Accept only a host-authorized chat stream and committed, scoped archive events. */
export function projectMriEvent(
  event: {
    project: string;
    kind: string;
    data: Fields;
    session?: string | null;
  },
  context: MriContext,
): DraftEvent[] {
  if (
    event.project !== context.projectId ||
    (event.session != null && event.session !== context.sessionId)
  )
    return [];
  const d = event.data;
  const emit = (type: string, data: unknown) => [
    validatedDraft(context.runId, type, data),
  ];
  if (event.kind === "artifact.published") {
    const execution = fields(d.execution);
    if (
      d.project !== context.projectId ||
      execution.session !== context.sessionId ||
      execution.turn !== context.turnId
    )
      return [];
    const version =
      context.artifactVersion ?? (d.kind === "document" ? 1 : undefined);
    if (version === undefined) return [];
    const files = Array.isArray(execution.files)
      ? execution.files.map(fields).filter((f) => f.role === "deliverable")
      : [];
    const mediaType = files.length === 1 ? files[0].mime : undefined;
    return emit("artifact.saved", {
      artifactId: d.id,
      version,
      title: d.title,
      mediaType: mediaType ?? "application/octet-stream",
    });
  }
  if (d.turn !== context.turnId) return [];
  const callId = d.runtimeCall ?? d.call;
  const details = context.includeToolDetails;
  switch (event.kind) {
    case "turn.started":
      return emit("run.started", {});
    case "turn.done":
      return emit("run.status", { status: "succeeded" });
    case "turn.failed":
      return emit("run.status", {
        status:
          d.reason === "cancelled"
            ? "cancelled"
            : d.reason === "timeout"
              ? "interrupted"
              : "failed",
      });
    case "reasoning.delta":
    case "reasoning.completed":
      if (d.source !== "summary" || d.interrupted === true) return [];
      return emit(event.kind, {
        messageId: d.message,
        text: d.text,
        visibility: "public-summary",
      });
    case "assistant.delta":
    case "assistant.message":
      if (d.interrupted === true) return [];
      return emit(
        event.kind === "assistant.delta"
          ? "message.delta"
          : "message.completed",
        {
          messageId: d.message,
          role: "assistant",
          text: d.text,
          ...(d.channel === "final"
            ? { phase: "final_answer" }
            : d.channel === "commentary"
              ? { phase: "commentary" }
              : {}),
        },
      );
    case "tool.input.delta":
      return details
        ? emit("tool.input.delta", { callId, name: d.name, text: d.text })
        : [];
    case "tool.input.completed":
      return details && d.interrupted !== true
        ? emit("tool.input.ready", { callId, name: d.name, input: d.text })
        : [];
    case "tool.started": {
      const input = fields(d.input);
      return emit("tool.started", {
        callId,
        name: d.name,
        ...(details && typeof input.text === "string"
          ? { input: publicToolValue(input) }
          : {}),
      });
    }
    case "tool.progress":
      return typeof d.message === "string"
        ? emit("tool.progress", { callId, message: d.message })
        : [];
    case "tool.completed":
    case "tool.failed": {
      const output = fields(d.output);
      return emit("tool.completed", {
        callId,
        name: d.name,
        status: event.kind === "tool.failed" ? "failed" : "succeeded",
        ...(details && typeof output.text === "string"
          ? { output: publicToolValue(output) }
          : {}),
        ...(details &&
        event.kind === "tool.failed" &&
        typeof d.message === "string"
          ? { error: d.message }
          : {}),
      });
    }
    default:
      return [];
  }
}
