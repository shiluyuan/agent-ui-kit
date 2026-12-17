import patch from "fast-json-patch";
import { validatedDraft } from "./draft.js";
import type { DraftEvent, Payload } from "../core/types.js";
type Frame = Record<string, unknown>;
interface Options {
  /** Explicitly attest that the upstream reasoning stream contains public summaries. */
  publicSummaries?: boolean;
  activity?: (
    kind: string,
    value: unknown,
  ) =>
    | Omit<Payload<"activity.snapshot">, "activityId" | "revision">
    | undefined;
  extension?: (event: Frame, runId: string) => DraftEvent[];
  interrupt?: (event: Frame, runId: string) => DraftEvent[];
}
const str = (v: unknown, field: string) => {
  if (typeof v !== "string" || !v) throw new Error("Missing AG-UI " + field);
  return v;
};
/** One ordered upstream run including its subagents. Recreate on full replay. */
export function createAgUiAdapter(options: Options = {}) {
  const messages = new Map<string, { text: string; role: string }>(),
    calls = new Map<string, { text: string; name: string }>();
  const activities = new Map<
    string,
    { value: unknown; revision: number; kind: string }
  >();
  let root: string | undefined;
  function explicit(e: Frame): DraftEvent[] {
    if (e.type === "RUN_STARTED") {
      if (root) throw new Error("Overlapping AG-UI runs");
      root = str(e.runId, "runId");
      messages.clear();
      calls.clear();
      activities.clear();
      return [
        validatedDraft(
          root,
          "run.started",
          e.parentRunId ? { parentRunId: e.parentRunId } : {},
        ),
      ];
    }
    if (!root) throw new Error("Expected RUN_STARTED");
    const run = typeof e.subagentRunId === "string" ? e.subagentRunId : root;
    const out = (kind: string, data: unknown) => [
      validatedDraft(run, kind, data),
    ];
    const key = (id: unknown) => JSON.stringify([run, str(id, "entity id")]);
    const t = String(e.type);
    if (t === "RUN_FINISHED" || t === "RUN_ERROR") {
      if (e.runId !== undefined && e.runId !== root)
        throw new Error("Run ID mismatch");
      const outcome = (e.outcome as Frame | undefined)?.type;
      const extra =
        outcome === "interrupt" ? (options.interrupt?.(e, root) ?? []) : [];
      const status =
        t === "RUN_ERROR"
          ? "failed"
          : outcome === "cancelled"
            ? "cancelled"
            : outcome === "interrupt"
              ? "paused"
              : "succeeded";
      const end = validatedDraft(root, "run.status", {
        status,
        ...(e.message ? { error: String(e.message) } : {}),
      });
      root = undefined;
      return [...extra, end];
    }
    if (t === "SUBAGENT_STARTED")
      return out("run.started", {
        parentRunId: e.parentSubagentRunId ?? root,
        label: e.name,
      });
    if (t === "SUBAGENT_FINISHED" || t === "SUBAGENT_ERROR")
      return out("run.status", {
        status: t === "SUBAGENT_ERROR" ? "failed" : "succeeded",
      });
    const reasoning = t.startsWith("REASONING_MESSAGE_");
    if (
      reasoning &&
      (options.publicSummaries !== true ||
        (e.visibility !== undefined && e.visibility !== "public-summary"))
    )
      return [];
    if (t.startsWith("TEXT_MESSAGE_") || reasoning) {
      const group = reasoning ? "reasoning" : "message",
        id = group + ":" + key(e.messageId);
      const previous = messages.get(id),
        value = previous ?? {
          text: "",
          role:
            e.role === "developer" ? "system" : String(e.role ?? "assistant"),
        };
      const data = (text: string) => ({
        messageId: e.messageId,
        text,
        ...(reasoning
          ? { visibility: "public-summary" }
          : { role: value.role }),
      });
      if (t.endsWith("_START")) {
        messages.set(id, value);
        return [];
      }
      if (t.endsWith("_CONTENT") || t.endsWith("_CHUNK")) {
        if (typeof e.delta !== "string")
          throw new Error("Missing message delta");
        value.text += e.delta;
        messages.set(id, value);
        return out(group + ".delta", data(e.delta));
      }
      if (t.endsWith("_END")) {
        messages.delete(id);
        return out(group + ".completed", data(value.text));
      }
    }
    if (t.startsWith("TOOL_CALL_")) {
      const id = key(e.toolCallId),
        callId = e.toolCallId;
      if (t === "TOOL_CALL_RESULT")
        return out("tool.completed", {
          callId,
          status: "unknown",
          output: e.content,
        });
      let call = calls.get(id);
      if (t === "TOOL_CALL_START" || (!call && t === "TOOL_CALL_CHUNK")) {
        call = { name: str(e.toolCallName, "toolCallName"), text: "" };
        calls.set(id, call);
        if (t === "TOOL_CALL_START") return [];
      }
      if (!call) throw new Error("Missing tool start");
      if (t === "TOOL_CALL_ARGS" || t === "TOOL_CALL_CHUNK") {
        if (typeof e.delta !== "string") return [];
        call.text += e.delta;
        return out("tool.input.delta", {
          callId,
          name: call.name,
          text: e.delta,
        });
      }
      if (t === "TOOL_CALL_END") {
        return out("tool.input.ready", {
          callId,
          name: call.name,
          input: JSON.parse(call.text || "{}"),
        });
      }
    }
    if (t === "ACTIVITY_SNAPSHOT" || t === "ACTIVITY_DELTA") {
      const id = key(e.messageId),
        prev = activities.get(id);
      if (t === "ACTIVITY_DELTA" && (!prev || !Array.isArray(e.patch)))
        throw new Error("Missing activity snapshot or patch");
      const value =
        t === "ACTIVITY_SNAPSHOT"
          ? e.content
          : patch.applyPatch(
              structuredClone(prev!.value),
              e.patch as patch.Operation[],
              true,
              false,
              true,
            ).newDocument;
      const revision = (prev?.revision ?? 0) + 1,
        kind = String(e.activityType ?? prev?.kind);
      activities.set(id, { value, revision, kind });
      const mapped = options.activity?.(kind, value);
      return mapped
        ? out("activity.snapshot", {
            ...mapped,
            activityId: e.messageId,
            revision,
          })
        : [];
    }
    return options.extension?.(e, run) ?? [];
  }
  type Fragment = {
    run: string;
    id: string;
    kind: "text" | "tool";
    subagentRunId?: string;
  };
  const fragments = new Map<string, Fragment>();
  function close(f: Fragment): DraftEvent[] {
    fragments.delete(JSON.stringify([f.run, f.kind]));
    return explicit(
      f.kind === "text"
        ? {
            type: "TEXT_MESSAGE_END",
            messageId: f.id,
            subagentRunId: f.subagentRunId,
          }
        : {
            type: "TOOL_CALL_END",
            toolCallId: f.id,
            subagentRunId: f.subagentRunId,
          },
    );
  }
  return (e: Frame): DraftEvent[] => {
    const run = typeof e.subagentRunId === "string" ? e.subagentRunId : root,
      t = e.type;
    if (!run) return explicit(e);
    const output: DraftEvent[] = [];
    if (
      t === "RUN_FINISHED" ||
      t === "RUN_ERROR" ||
      t === "SUBAGENT_FINISHED" ||
      t === "SUBAGENT_ERROR"
    ) {
      for (const f of [...fragments.values()])
        if (t === "RUN_FINISHED" || t === "RUN_ERROR" || f.run === run) {
          if (
            f.kind === "tool" &&
            (t === "RUN_ERROR" || t === "SUBAGENT_ERROR")
          )
            fragments.delete(JSON.stringify([f.run, f.kind]));
          else output.push(...close(f));
        }
    }
    if (t === "TEXT_MESSAGE_CHUNK" || t === "TOOL_CALL_CHUNK") {
      const kind = t === "TEXT_MESSAGE_CHUNK" ? "text" : "tool",
        group = JSON.stringify([run, kind]);
      const prev = fragments.get(group),
        id = str(
          (kind === "text" ? e.messageId : e.toolCallId) ?? prev?.id,
          "first chunk id",
        );
      if (prev && prev.id !== id) output.push(...close(prev));
      if (!prev || prev.id !== id) {
        const subagentRunId =
          typeof e.subagentRunId === "string" ? e.subagentRunId : undefined;
        fragments.set(group, { run, id, kind, subagentRunId });
        explicit({
          ...e,
          type: kind === "text" ? "TEXT_MESSAGE_START" : "TOOL_CALL_START",
          messageId: id,
          toolCallId: id,
        });
      }
      if (e.delta !== undefined)
        output.push(
          ...explicit({
            ...e,
            type: kind === "text" ? "TEXT_MESSAGE_CONTENT" : "TOOL_CALL_ARGS",
            messageId: id,
            toolCallId: id,
          }),
        );
      return output;
    }
    if (t === "TOOL_CALL_RESULT") {
      const f = fragments.get(JSON.stringify([run, "tool"]));
      if (f && f.id === e.toolCallId) output.push(...close(f));
    }
    return [...output, ...explicit(e)];
  };
}
