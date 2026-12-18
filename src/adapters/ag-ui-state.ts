import patch, { type Operation } from "fast-json-patch";

/** The v1 wire vocabulary. These are not names for local reducer events. */
export const agUiFamilies = {
  lifecycle: [
    "RUN_STARTED",
    "RUN_FINISHED",
    "RUN_ERROR",
    "STEP_STARTED",
    "STEP_FINISHED",
  ],
  text: [
    "TEXT_MESSAGE_START",
    "TEXT_MESSAGE_CONTENT",
    "TEXT_MESSAGE_END",
    "TEXT_MESSAGE_CHUNK",
  ],
  tools: [
    "TOOL_CALL_START",
    "TOOL_CALL_ARGS",
    "TOOL_CALL_END",
    "TOOL_CALL_RESULT",
    "TOOL_CALL_CHUNK",
  ],
  state: ["STATE_SNAPSHOT", "STATE_DELTA", "MESSAGES_SNAPSHOT"],
  reasoning: [
    "REASONING_START",
    "REASONING_MESSAGE_START",
    "REASONING_MESSAGE_CONTENT",
    "REASONING_MESSAGE_END",
    "REASONING_MESSAGE_CHUNK",
    "REASONING_END",
    "REASONING_ENCRYPTED_VALUE",
  ],
  activity: ["ACTIVITY_SNAPSHOT", "ACTIVITY_DELTA"],
  subagents: ["SUBAGENT_STARTED", "SUBAGENT_FINISHED", "SUBAGENT_ERROR"],
  passthrough: ["RAW", "CUSTOM"],
} as const;
export type AgUiEventType =
  (typeof agUiFamilies)[keyof typeof agUiFamilies][number];
export const agUiEventTypes = Object.freeze(Object.values(agUiFamilies).flat());

type MessageRef = { id: string; role: string };
function indexMessages<T extends MessageRef>(messages: readonly T[]) {
  const map = new Map<string, T>();
  for (const m of messages) {
    if (
      !m ||
      typeof m.id !== "string" ||
      !m.id.trim() ||
      typeof m.role !== "string" ||
      !m.role.trim() ||
      map.has(m.id)
    )
      throw Error("Invalid or duplicate AG-UI message");
    map.set(m.id, m);
  }
  return map;
}
/** Preserve the position of known ids. Activity and reasoning are owned
 * locally unless the producer includes the respective role in this snapshot.
 * Reconcile trusted host records, never turn arbitrary history into UI text. */
export function reconcileAgUiMessages<T extends MessageRef>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const old = indexMessages(existing),
    next = indexMessages(incoming);
  const roles = new Set(incoming.map((m) => m.role));
  const result: T[] = [];
  for (const m of old.values()) {
    const replacement = next.get(m.id);
    if (replacement) result.push(replacement);
    else if (
      (m.role === "reasoning" || m.role === "activity") &&
      !roles.has(m.role)
    )
      result.push(m);
  }
  for (const m of incoming) if (!old.has(m.id)) result.push(m);
  return result;
}

// Validate both pointers (including copy/move sources) before applying to
// an isolated clone. A rejected patch never mutates the previous baseline.
export function applyAgUiPatch(value: unknown, delta: unknown) {
  if (!Array.isArray(delta) || delta.length > 1024)
    throw Error("Invalid AG-UI patch");
  for (const op of delta) {
    if (
      !op ||
      typeof op !== "object" ||
      !["add", "replace", "remove", "test", "move", "copy"].includes(op.op)
    )
      throw Error("Invalid AG-UI operation");
    for (const path of [
      op.path,
      ...(["copy", "move"].includes(op.op) ? [op.from] : []),
    ]) {
      if (
        typeof path !== "string" ||
        (path !== "" && !path.startsWith("/")) ||
        path.length > 4096 ||
        /~(?![01])/.test(path) ||
        path
          .split("/")
          .some((k) => ["__proto__", "prototype", "constructor"].includes(k))
      )
        throw Error("Invalid AG-UI pointer");
    }
  }
  return patch.applyPatch(
    structuredClone(value),
    structuredClone(delta) as Operation[],
    true,
    true,
    true,
  ).newDocument;
}

export interface AgUiStateOptions {
  /** Trusted host state, scoped to one thread. Supply the baseline for a new run. */
  initialState?: (rootRunId: string) => unknown;
  onState?: (value: unknown, rootRunId: string) => void;
  /** Host-only snapshot. Reconcile in the store, then project authorized content. */
  onMessages?: (
    messages: readonly (MessageRef & Record<string, unknown>)[],
    rootRunId: string,
  ) => void;
  /** Opt in to visible step rows. Names must be safe to display. */
  steps?: boolean;
  onReasoningBoundary?: (
    phase: "start" | "end",
    id: string,
    runId: string,
  ) => void;
}
export function createAgUiState(opts: AgUiStateOptions) {
  let current: unknown;
  return {
    reset(root: string) {
      current = structuredClone(opts.initialState?.(root));
    },
    update(e: Record<string, unknown>, root: string) {
      if (e.type === "MESSAGES_SNAPSHOT" && opts.onMessages) {
        if (!Array.isArray(e.messages)) throw Error("Invalid AG-UI history");
        indexMessages(e.messages);
        opts.onMessages(structuredClone(e.messages), root);
        return true;
      }
      if (
        !opts.onState ||
        (e.type !== "STATE_SNAPSHOT" && e.type !== "STATE_DELTA")
      )
        return false;
      if (e.type === "STATE_DELTA" && current === undefined)
        throw Error("Missing AG-UI state baseline");
      const next =
        e.type === "STATE_SNAPSHOT"
          ? structuredClone(e.snapshot)
          : applyAgUiPatch(current, e.delta);
      if (next === undefined) throw Error("Invalid AG-UI snapshot");
      opts.onState(structuredClone(next), root);
      current = next;
      return true;
    },
  };
}
