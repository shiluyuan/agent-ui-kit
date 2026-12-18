export * from "./ag-ui-recovery.js";
import { projectAgUiUsage } from "./ag-ui-usage.js";
import {
  applyAgUiPatch,
  createAgUiState,
  type AgUiStateOptions,
} from "./ag-ui-state.js";
export {
  agUiEventTypes,
  agUiFamilies,
  reconcileAgUiMessages,
  applyAgUiPatch,
  type AgUiEventType,
} from "./ag-ui-state.js";
import { validatedDraft } from "./draft.js";
import type { DraftEvent, Payload } from "../core/types.js";
type Frame = Record<string, unknown>;
export interface AgUiOptions extends AgUiStateOptions {
  /** Explicitly attest that the upstream reasoning stream contains public summaries. */
  publicSummaries?: boolean;
  activity?: (
    kind: string,
    value: unknown,
  ) =>
    Omit<Payload<"activity.snapshot">, "activityId" | "revision"> | undefined;
  extension?: (event: Frame, runId: string) => DraftEvent[];
  interrupt?: (event: Frame, runId: string) => DraftEvent[];
}
const str = (v: unknown, field: string) => {
  if (typeof v !== "string" || !v) throw new Error("Missing AG-UI " + field);
  return v;
};
/** One ordered upstream run including its subagents. Recreate on full replay. */
export function createAgUiAdapter(options: AgUiOptions = {}) {
  const messages = new Map<string, { text: string; role: string }>(),
    calls = new Map<string, { text: string; name: string }>();
  const activities = new Map<
    string,
    { value: unknown; revision: number; kind: string }
  >();
  const shared = createAgUiState(options);
  const steps = new Map<string, { id: string; revision: number }>();
  const unanswered = new Set<string>();
  const owners = new Map<string, string>();
  const privateIds = new Set<string>();
  const privateNames = new Set<string>();
  let privateContinuation = false;
  let stepId = 0;
  let root: string | undefined;
  function explicit(e: Frame): DraftEvent[] {
    if (e.type === "RUN_STARTED") {
      if (root) throw new Error("Overlapping AG-UI runs");
      const rootId = str(e.runId, "runId");
      shared.reset(rootId);
      root = rootId;
      steps.clear();
      owners.clear();
      unanswered.clear();
      privateIds.clear();
      privateNames.clear();
      privateContinuation = false;
      stepId = 0;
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
      const pending =
        status === "succeeded" || status === "paused" ? [...unanswered] : [];
      const declared = (e.outcome as Frame | undefined)?.pendingToolCallIds;
      if (
        declared !== undefined &&
        (!Array.isArray(declared) ||
          (declared.length &&
            JSON.stringify(pending) !== JSON.stringify(declared)))
      )
        throw Error("Conflicting pending tool calls");
      const usage = projectAgUiUsage(root, e.usage);
      const end = validatedDraft(root, "run.status", {
        ...(pending.length ? { pendingToolCallIds: pending } : {}),
        status,
        ...(e.message ? { error: String(e.message) } : {}),
      });
      root = undefined;
      return [...extra, ...usage, end];
    }
    if (t === "REASONING_ENCRYPTED_VALUE") return [];
    if (t === "REASONING_START" || t === "REASONING_END") {
      options.onReasoningBoundary?.(
        t === "REASONING_START" ? "start" : "end",
        str(e.messageId, "messageId"),
        run,
      );
      return [];
    }
    if (shared.update(e, root)) return [];
    if (options.steps && (t === "STEP_STARTED" || t === "STEP_FINISHED")) {
      const title = str(e.stepName, "stepName"),
        id = key(title);
      const start = t === "STEP_STARTED",
        prev = steps.get(id);
      if (start === !!prev) throw Error("Unpaired AG-UI step");
      const item = prev ?? {
        id: "ag-ui:step:" + String(stepId + 1),
        revision: 1,
      };
      const result = out("activity.snapshot", {
        activityId: item.id,
        revision: start ? 1 : 2,
        kind: "step",
        title,
        status: start ? "running" : "ended",
      });
      if (start) {
        stepId++;
        steps.set(id, item);
      } else steps.delete(id);
      return result;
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
      if (t === "TOOL_CALL_RESULT" && run === root)
        unanswered.delete(String(callId));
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
        if (run === root) unanswered.add(String(callId));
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
      if (t === "ACTIVITY_SNAPSHOT" && prev && e.replace === false) return [];
      if (t === "ACTIVITY_DELTA" && !prev) return [];
      if (t === "ACTIVITY_DELTA" && !Array.isArray(e.patch))
        throw new Error("Missing activity snapshot or patch");
      const value =
          t === "ACTIVITY_SNAPSHOT"
            ? e.content
            : applyAgUiPatch(prev!.value, e.patch),
        revision = (prev?.revision ?? 0) + 1,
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
    kind: "text" | "tool" | "reasoning";
    subagentRunId?: string;
  };
  const fragments = new Map<string, Fragment>();
  function close(f: Fragment): DraftEvent[] {
    fragments.delete(JSON.stringify([f.run, f.kind]));
    return explicit(
      f.kind !== "tool"
        ? {
            type:
              f.kind === "text" ? "TEXT_MESSAGE_END" : "REASONING_MESSAGE_END",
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
    const t = e.type;
    if (typeof t !== "string") throw Error("Missing AG-UI type");
    if (t === "REASONING_ENCRYPTED_VALUE") return [];
    if (t.startsWith("REASONING_MESSAGE_")) {
      if (options.publicSummaries !== true) return [];
      const id = e.messageId;
      const owner =
        e.subagentRunId ??
        (typeof id === "string" ? owners.get("reasoning:" + id) : undefined) ??
        root;
      const k = JSON.stringify([owner, id]);
      const denied =
        e.visibility !== undefined && e.visibility !== "public-summary";
      if (
        denied &&
        typeof id === "string" &&
        (t.endsWith("_START") ||
          t.endsWith("_CHUNK") ||
          (t.endsWith("_CONTENT") && !messages.has("reasoning:" + k)))
      ) {
        privateIds.add(k);
        privateNames.add(id);
      }
      if (
        denied ||
        privateIds.has(k) ||
        (typeof id === "string" &&
          e.subagentRunId === undefined &&
          privateNames.has(id) &&
          !owners.has("reasoning:" + id))
      ) {
        privateContinuation = true;
        return [];
      }
      if (id === undefined && privateContinuation) return [];
      if (id !== undefined) privateContinuation = false;
    }
    if (
      t.startsWith("SUBAGENT_") &&
      (!str(e.subagentRunId, "subagentRunId") || e.subagentRunId === root)
    )
      throw Error("Invalid AG-UI subagent");
    // Continuation frames can omit their owner. Never route a child's text
    // or tool output to the parent on account of a missing tag.
    const family = t.startsWith("TOOL_CALL_")
      ? "tool"
      : t.startsWith("TEXT_MESSAGE_")
        ? "text"
        : t.startsWith("REASONING_MESSAGE_")
          ? "reasoning"
          : "";
    const entity = family === "tool" ? e.toolCallId : e.messageId;
    if (root && family && typeof entity === "string") {
      const key = family + ":" + entity,
        owner = owners.get(key);
      if (owner && e.subagentRunId !== undefined && e.subagentRunId !== owner)
        throw Error("AG-UI owner mismatch");
      if (owner && owner !== root && e.subagentRunId === undefined)
        e = { ...e, subagentRunId: owner };
      if (!owner)
        owners.set(
          key,
          typeof e.subagentRunId === "string" ? e.subagentRunId : root,
        );
    }
    if (
      root &&
      family &&
      entity === undefined &&
      e.subagentRunId === undefined &&
      t.endsWith("_CHUNK")
    ) {
      const active = [...fragments.values()].filter((f) => f.kind === family);
      if (active.length > 1) throw Error("Ambiguous AG-UI chunk owner");
      if (active[0]?.subagentRunId)
        e = { ...e, subagentRunId: active[0].subagentRunId };
    }
    const run = typeof e.subagentRunId === "string" ? e.subagentRunId : root;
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
    if (t === "TEXT_MESSAGE_END" || t === "TOOL_CALL_END") {
      const f = fragments.get(JSON.stringify([run, family]));
      if (f && f.id === entity) fragments.delete(JSON.stringify([run, family]));
    }
    if (t === "REASONING_END" || t === "REASONING_MESSAGE_END") {
      const f = fragments.get(JSON.stringify([run, "reasoning"]));
      if (f && t === "REASONING_END") output.push(...close(f));
      else if (f && f.id === e.messageId)
        fragments.delete(JSON.stringify([run, "reasoning"]));
    }
    if (
      t === "TEXT_MESSAGE_CHUNK" ||
      t === "TOOL_CALL_CHUNK" ||
      t === "REASONING_MESSAGE_CHUNK"
    ) {
      const kind =
          t === "TEXT_MESSAGE_CHUNK"
            ? "text"
            : t === "REASONING_MESSAGE_CHUNK"
              ? "reasoning"
              : "tool",
        group = JSON.stringify([run, kind]);
      const prev = fragments.get(group),
        id = str(
          (kind !== "tool" ? e.messageId : e.toolCallId) ?? prev?.id,
          "first chunk id",
        );
      if (prev && prev.id !== id) output.push(...close(prev));
      if (!prev || prev.id !== id) {
        const subagentRunId =
          typeof e.subagentRunId === "string" ? e.subagentRunId : undefined;
        fragments.set(group, { run, id, kind, subagentRunId });
        explicit({
          ...e,
          type:
            kind === "text"
              ? "TEXT_MESSAGE_START"
              : kind === "reasoning"
                ? "REASONING_MESSAGE_START"
                : "TOOL_CALL_START",
          messageId: id,
          toolCallId: id,
        });
      }
      if (e.delta !== undefined)
        output.push(
          ...explicit({
            ...e,
            type:
              kind === "text"
                ? "TEXT_MESSAGE_CONTENT"
                : kind === "reasoning"
                  ? "REASONING_MESSAGE_CONTENT"
                  : "TOOL_CALL_ARGS",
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

/** Fold SDK-validated streams before committing terminal rows to an immutable
 * event log. A late error supersedes success. An upstream text id can reopen. */
export function projectAgUiRun(
  events: readonly Frame[],
  { requestRunId, ...options }: AgUiOptions & { requestRunId: string },
): DraftEvent[] {
  const frames = events.filter(
    (event, i) =>
      !(event.type === "RUN_FINISHED" && events[i + 1]?.type === "RUN_ERROR"),
  );
  if (frames[0]?.type === "RUN_ERROR")
    frames.unshift({
      type: "RUN_STARTED",
      runId: frames[0].runId ?? requestRunId,
    });
  const accept = createAgUiAdapter(options);
  const drafts: DraftEvent[] = [];
  let start = 0;
  for (const frame of frames) {
    if (frame.type === "RUN_STARTED") start = drafts.length;
    drafts.push(...accept(frame));
    if (frame.type === "MESSAGES_SNAPSHOT" && Array.isArray(frame.messages)) {
      // Only replace previously displayed text. Never surface unrelated history.
      const incoming = new Map(frame.messages.map((m) => [m.id, m]));
      const seen = new Set<string>();
      for (let i = drafts.length - 1; i >= start; i--) {
        const row = drafts[i];
        if (row.type !== "message.delta" && row.type !== "message.completed")
          continue;
        const id = row.data.messageId,
          m = incoming.get(id);
        if (
          !seen.has(id) &&
          m?.role === row.data.role &&
          typeof m.content === "string"
        ) {
          drafts[i] = validatedDraft(row.runId!, "message.completed", {
            ...row.data,
            text: m.content,
          });
          seen.add(id);
        } else drafts.splice(i, 1);
      }
    }
  }
  const previous = new Map<string, number>(),
    drop = new Set<number>();
  for (const [index, draft] of drafts.entries()) {
    if (draft.type !== "message.completed" && draft.type !== "message.delta")
      continue;
    const id = JSON.stringify([draft.runId, draft.data.messageId]);
    const old = previous.get(id);
    if (old !== undefined) {
      const first = drafts[old];
      if (
        first.type !== "message.completed" ||
        first.data.role !== draft.data.role
      )
        throw Error("Inconsistent reopened message");
      drop.add(old);
      if (draft.type === "message.completed")
        drafts[index] = validatedDraft(draft.runId!, "message.completed", {
          ...draft.data,
          text: first.data.text + draft.data.text,
        });
    }
    if (draft.type === "message.completed") previous.set(id, index);
  }
  return drafts.filter((_, index) => !drop.has(index));
}
