import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./draft.js";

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

/**
 * Register on the server for exactly one active run. Loom's Messages.pump
 * treats any fulfilled promise (even {state: "rejected"}) as delivery.
 * Keep retries and late receipt reconciliation with the durable host queue.
 */
export function createLoomSteerControl(
  nativeTurnId: string,
  steerAndWait: (
    expectedTurnId: string,
    input: string,
    clientRequestId: string,
  ) => Promise<{ state: "accepted" | "rejected" | "unconfirmed" }>,
): (id: string, content: string) => Promise<void> {
  if (!nativeTurnId.trim()) throw new Error("Missing Loom turn ID");
  return async (id, content) => {
    let state;
    try {
      state = (await steerAndWait(nativeTurnId, content, id)).state;
    } catch {
      // Transport exceptions can contain private data. Loom persists the
      // error message and reads the rejected flag, so never pass them on.
      state = "unconfirmed";
    }
    if (state === "accepted") return;
    if (state === "rejected")
      throw Object.assign(new Error("执行端拒绝了本轮补充"), {
        rejected: true,
      });
    throw new Error("执行端未确认投递，请先核对原生会话");
  };
}

/** A persisted task event from the REST page, SSE stream, or Tasks.emit. */
export interface LoomEvent {
  readonly id: string;
  readonly sequence: string | number;
  readonly type: string;
  readonly payload: Fields;
  readonly run_id?: string;
  readonly organization_id?: string;
  readonly task_id?: string;
  readonly runId?: string;
  readonly organizationId?: string;
  readonly taskId?: string;
}

export interface LoomEventContext {
  /** Bind to the authorized task and run before reading any events. */
  organizationId: string;
  taskId: string;
  runId: string;
  /** Bind only the corresponding in-turn request, never the initial input. */
  steer?: { clientRequestId: string; nativeTurnId: string };
  /** Optional, localized title for an authorized plan. */
  planTitle?: string;
  publicInput?: unknown;
  publicOutput?: unknown;
}

const childStates = new Map<unknown, string>([
  ["pendingInit", "pending"],
  ["running", "running"],
  ["completed", "succeeded"],
  ["failed", "failed"],
  ["errored", "failed"],
  ["interrupted", "interrupted"],
  ["stopped", "interrupted"],
  ["shutdown", "closed"],
]);

const capabilities = [
  ["permissions", "approval"],
  ["userInput", "interaction"],
  ["resume", "native-resume"],
  ["cancel", "cancel"],
  ["steer", "steer"],
] as const;

/**
 * Call once per committed Loom event, after deduplication by source ID.
 * The REST page omits task and organization. Its URL and authenticated
 * response must already belong to context. SSE and Tasks.emit include both.
 */
export function projectLoomEvent(
  event: LoomEvent,
  context: LoomEventContext,
): DraftEvent[] {
  const { organizationId, taskId, runId, steer, planTitle } = context;
  if (
    !organizationId ||
    !taskId ||
    !runId ||
    !event.id ||
    (event.run_id === undefined && event.runId === undefined) ||
    (event.runId !== undefined && event.runId !== runId) ||
    (event.run_id !== undefined && event.run_id !== runId) ||
    (event.organizationId !== undefined &&
      event.organizationId !== organizationId) ||
    (event.organization_id !== undefined &&
      event.organization_id !== organizationId) ||
    (event.taskId !== undefined && event.taskId !== taskId) ||
    (event.task_id !== undefined && event.task_id !== taskId)
  )
    return [];
  const revision = Number(event.sequence);
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    String(revision) !== String(event.sequence)
  )
    throw new Error("Invalid Loom event sequence");
  const data = fields(event.payload);
  const emit = (type: string, body: unknown) => [
    validatedDraft(runId, type, body),
  ];
  // Loom deltas have no native item ID. The execution result replaces
  // the accumulated stream, including any intermediate commentary.
  const message = { messageId: "loom-output", role: "assistant" };
  switch (event.type) {
    case "run.started":
      return emit("run.started", {
        ...(typeof data.agentId === "string" && { agentId: data.agentId }),
        ...(typeof data.agentName === "string" && { label: data.agentName }),
        ...(typeof data.engine === "string" && { engine: data.engine }),
      });
    case "runtime.capabilities":
      return emit("run.capabilities", {
        enabled: capabilities
          .filter(([key]) => data[key] === true)
          .map(([, name]) => name),
      });
    case "message.delta":
      return emit("message.delta", { ...message, text: data.text });
    case "run.completed":
      // Waiting for children or review affects the task, not this execution.
      return [
        validatedDraft(runId, "message.completed", {
          ...message,
          text: data.output,
          phase: "final_answer",
        }),
        validatedDraft(runId, "run.status", { status: "succeeded" }),
      ];
    case "run.failed":
    case "run.cancelled":
      return emit("run.status", {
        status: event.type === "run.failed" ? "failed" : "cancelled",
      });
    case "message.accepted":
    case "message.failed":
      if (!steer || data.id !== steer.clientRequestId) return [];
      return emit("input.receipt", {
        clientRequestId: steer.clientRequestId,
        nativeTurnId: steer.nativeTurnId,
        state: event.type === "message.accepted" ? "accepted" : "rejected",
      });
    case "native.child": {
      const status = childStates.get(data.status) ?? "unknown";
      const phase =
        status === "pending"
          ? "started"
          : status === "running" || status === "unknown"
            ? "updated"
            : "ended";
      return emit("delegation.observed", {
        nativeChildId: data.id,
        revision,
        phase,
        status,
      });
    }
    case "plan.updated": {
      if (!planTitle || !Array.isArray(data.steps)) return [];
      const steps = data.steps.map((value, index) => {
        const step = fields(value);
        return {
          id: String(index + 1),
          label: step.step,
          status:
            step.status === "completed"
              ? "succeeded"
              : step.status === "inProgress"
                ? "running"
                : step.status,
        };
      });
      return emit("activity.snapshot", {
        activityId: "loom-plan",
        revision,
        kind: "plan",
        title: planTitle,
        status: "running",
        steps,
      });
    }
    case "tool.started":
    case "tool.completed": {
      // Codex wraps non-tool items as tool events too.
      const item = fields(
        event.type === "tool.started" ? data.input : data.result,
      );
      if (
        item.type === "userMessage" ||
        item.type === "collabAgentToolCall" ||
        item.type === "plan"
      )
        return [];
      return projectLoomTool(event.type, data, context);
    }
    default:
      return [];
  }
}
