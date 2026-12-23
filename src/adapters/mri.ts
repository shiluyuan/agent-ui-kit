import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./draft.js";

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
        ...(typeof d.name === "string" ? { name: d.name } : {}),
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

export interface MriTask {
  project: string;
  origin_session: string;
  session: string;
  id: string;
  title: string;
  status:
    | "queued"
    | "running"
    | "waiting_input"
    | "completed"
    | "failed"
    | "cancelled"
    | "interrupted";
}

/** Project an authorized ResearchTask snapshot. MRI's own revision counts rounds, not state transitions. */
export function projectMriTask(
  task: MriTask,
  context: {
    projectId: string;
    sessionId: string;
    revision: number;
    linked?: boolean;
    originRunId?: string;
    originMessageId?: string;
  },
): DraftEvent[] {
  if (
    task.project !== context.projectId ||
    (task.origin_session !== context.sessionId &&
      task.session !== context.sessionId)
  )
    return [];
  if (!context.linked && !context.originRunId && !context.originMessageId)
    throw Error("Missing MRI task origin");
  const origin = context.linked ? null : (context.originRunId ?? null);
  return [
    validatedDraft(origin, context.linked ? "task.updated" : "task.linked", {
      ...(origin ? { originRunId: origin } : {}),
      ...(!context.linked && context.originMessageId
        ? { originMessageId: context.originMessageId }
        : {}),
      taskId: task.id,
      title: task.title,
      revision: context.revision,
      status: task.status === "completed" ? "succeeded" : task.status,
    }),
  ];
}

export interface MriEvent {
  id: number;
  project: string;
  session?: string | null;
  kind: string;
  data: Fields;
}

function plan(event: MriEvent, runId: string): DraftEvent[] {
  const { activity, steps, explanation } = event.data;
  if (typeof activity !== "string" || !activity.trim() || !Array.isArray(steps))
    return [];
  const items = steps.map(fields).flatMap(({ step, status }, index) =>
    typeof step === "string" && step.trim()
      ? [
          {
            id: String(index + 1),
            label: step,
            status:
              status === "completed"
                ? "succeeded"
                : status === "running"
                  ? "running"
                  : "pending",
          },
        ]
      : [],
  );
  if (!items.length) return [];
  return [
    validatedDraft(runId, "activity.snapshot", {
      activityId: activity,
      revision: event.id,
      kind: "plan",
      title: "执行计划",
      status: items.every((s) => s.status === "succeeded")
        ? "succeeded"
        : "running",
      steps: items,
      ...(typeof explanation === "string"
        ? { explanation: Array.from(explanation).slice(0, 1000).join("") }
        : {}),
    }),
  ];
}

type Reply = {
  text: string;
  phase?: "commentary" | "final_answer";
  settled: boolean;
  interrupted: boolean;
};

/** One ordered, authorized MRI turn. Recreate from its full history on resync. */
export function createMriTurnAdapter(context: MriContext) {
  let cursor = 0,
    archiveCursor = 0,
    closed = false;
  let meta: { agentId?: string; model?: string } = {};
  const messages = new Map<string, Reply>();
  const calls = new Map<string, string>();
  const toolNames = new Map<string, string>();
  const ready = new Set<string>();
  const executing = new Set<string>();
  const finished = new Set<string>();
  const summaries = new Set<string>();
  const draft = (type: string, data: unknown) =>
    validatedDraft(context.runId, type, data);
  const answer = "mri:answer";

  // A provider can revise its message snapshot. Only turn.done commits the final text.
  function reply(kind: string, d: Fields): DraftEvent[] {
    const legacy = kind === "turn.delta";
    if (
      typeof d.text !== "string" ||
      (!legacy && typeof d.message !== "string")
    )
      return [];
    if (legacy && messages.size && !messages.has(answer)) return [];
    const id =
      legacy || (messages.has(answer) && d.channel !== "commentary")
        ? answer
        : "mri:message:" + d.message;
    const previous = messages.get(id);
    const delta = legacy || kind === "assistant.delta";
    if (delta && (previous?.settled || (id === answer && !legacy))) return [];
    const interrupted = kind === "assistant.attempt" || d.interrupted === true;
    // An unsuccessful attempt may contain diagnostics. Keep only previously visible fragments.
    if (interrupted) {
      if (previous) messages.set(id, { ...previous, interrupted: true });
      return [];
    }
    const phase =
      d.channel === "commentary"
        ? "commentary"
        : legacy || d.channel === "final"
          ? "final_answer"
          : previous?.phase;
    const out = draft(delta ? "message.delta" : "message.snapshot", {
      messageId: id,
      role: "assistant",
      text: d.text,
      ...(phase ? { phase } : {}),
    });
    messages.set(id, {
      text: delta ? (previous?.text ?? "") + d.text : d.text,
      phase,
      settled: !delta,
      interrupted,
    });
    return [out];
  }

  function end(event: MriEvent): DraftEvent[] {
    const text = event.kind === "turn.done" ? event.data.text : undefined;
    const replies = [...messages];
    const final = replies.filter(
      ([, value]) => !value.interrupted && value.phase === "final_answer",
    );
    const last = replies.at(-1);
    const result: DraftEvent[] = [];
    // Preserve multipart answers when they match the committed reply exactly.
    const split =
      final.length > 1 && final.map(([, m]) => m.text).join("\n\n") === text;
    const primary =
      final.at(-1) ??
      (last && !last[1].interrupted && !last[1].phase && last[1].text === text
        ? last
        : undefined);
    for (const [messageId, value] of replies) {
      const selected = messageId === primary?.[0];
      if (value.interrupted || (!value.settled && text === undefined)) continue;
      result.push(
        draft("message.completed", {
          messageId,
          text:
            selected && !split && typeof text === "string" ? text : value.text,
          role: "assistant",
          phase:
            selected || (split && value.phase === "final_answer")
              ? "final_answer"
              : "commentary",
        }),
      );
    }
    if (!primary && typeof text === "string" && text)
      result.push(
        draft("message.completed", {
          messageId: answer,
          text,
          role: "assistant",
          phase: "final_answer",
        }),
      );
    result.push(...projectMriEvent(event, context));
    closed = true;
    messages.clear();
    return result;
  }

  function tool(event: MriEvent): DraftEvent[] {
    const { data: d, kind } = event;
    // Startup recovery can emit a terminal receipt with just the execution ID.
    const call = typeof d.call === "string" ? d.call : undefined;
    const id = (call && calls.get(call)) ?? d.runtimeCall ?? call;
    if (typeof id !== "string" || finished.has(id)) return [];
    if (kind.startsWith("tool.input.") && executing.has(id)) return [];
    if (kind === "tool.input.delta" && ready.has(id)) return [];
    // A provider and its executor can use different aliases for one call.
    // The reducer binds the name on the first visible event, not a hidden input.
    const name = toolNames.get(id);
    const useStdout =
      context.includeToolDetails &&
      kind === "tool.progress" &&
      typeof d.message !== "string" &&
      typeof d.stdout === "string" &&
      d.stdout.length > 0;
    const out = projectMriEvent(
      {
        ...event,
        data: {
          ...d,
          runtimeCall: id,
          ...(name && typeof d.name === "string" ? { name } : {}),
          ...(useStdout ? { message: d.stdout } : {}),
        },
      },
      context,
    );
    if (!name && out.length) {
      const first = out[0].data;
      toolNames.set(id, "name" in first && first.name ? first.name : id);
    }
    if (call) calls.set(call, id);
    if (kind === "tool.input.completed" && out.length) ready.add(id);
    if (kind === "tool.started" || kind === "tool.progress") executing.add(id);
    if (kind === "tool.completed" || kind === "tool.failed") finished.add(id);
    return out;
  }

  function convert(event: MriEvent): DraftEvent[] {
    const { kind, data: d } = event;
    if (kind === "turn.user") {
      const user = draft("message.completed", {
        messageId: "mri:user",
        role: "user",
        text: d.text,
      });
      meta = {
        ...(typeof d.agent === "string" && d.agent.trim()
          ? { agentId: d.agent }
          : {}),
        ...(typeof d.model === "string" && d.model.trim()
          ? { model: d.model }
          : {}),
      };
      return [user, draft("run.status", { status: "queued" })];
    }
    if (kind === "turn.started") return [draft("run.started", meta)];
    if (kind === "turn.done" || kind === "turn.failed") return end(event);
    if (kind === "agent.plan") return plan(event, context.runId);
    if (
      kind === "turn.delta" ||
      kind === "assistant.delta" ||
      kind === "assistant.message" ||
      kind === "assistant.attempt"
    )
      return reply(kind, d);
    if (kind.startsWith("tool.")) return tool(event);
    if (kind.startsWith("reasoning.") && typeof d.message === "string") {
      if (summaries.has(d.message)) return [];
      const out = projectMriEvent(event, context);
      if (kind === "reasoning.completed" && out.length)
        summaries.add(d.message);
      return out;
    }
    return projectMriEvent(event, context);
  }

  return (event: MriEvent): DraftEvent[] => {
    if (
      event.project !== context.projectId ||
      (event.session != null && event.session !== context.sessionId)
    )
      return [];
    const archive = event.kind === "artifact.published";
    if (
      !archive &&
      (event.session === null || closed || event.data.turn !== context.turnId)
    )
      return [];
    if (!Number.isSafeInteger(event.id) || event.id < 1)
      throw Error("Invalid MRI event ID");
    // Project archives use a distinct feed and must not advance the chat cursor.
    if (archive) {
      if (event.id <= archiveCursor) return [];
      const out = projectMriEvent(event, context);
      if (out.length) archiveCursor = event.id;
      return out;
    }
    if (event.id <= cursor) return [];
    const out = convert(event);
    cursor = event.id;
    return out;
  };
}
