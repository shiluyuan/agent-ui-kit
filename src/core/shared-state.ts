import patch, { type Operation } from "fast-json-patch";
import { canonical } from "./validation.js";
import type { JsonPatchOperation, JsonValue, RuntimeStateEvent } from "./runtime-to-ui.js";

export interface SharedStateSnapshot<T extends JsonValue = JsonValue> {
  readonly stateId: string;
  readonly revision: number;
  readonly value: T;
}

export type SharedStateEvent =
  | {
      readonly type: "state.snapshot";
      readonly stateId: string;
      readonly revision: number;
      readonly value: JsonValue;
    }
  | {
      readonly type: "state.delta";
      readonly stateId: string;
      readonly baseRevision: number;
      readonly revision: number;
      readonly patch: readonly JsonPatchOperation[];
    }
  | {
      readonly type: "state.reset";
      readonly stateId: string;
      readonly revision: number;
      readonly value: JsonValue;
    }
  | {
      readonly type: "state.conflict";
      readonly stateId: string;
      readonly revision: number;
      readonly reason: string;
    };

export interface SharedStateConflict {
  readonly revision: number;
  readonly reason: string;
}

export class SharedStateConflictError extends Error {
  readonly expected: number;
  readonly received: number;
  constructor(message: string, expected: number, received: number) {
    super(message);
    this.name = "SharedStateConflictError";
    this.expected = expected;
    this.received = received;
  }
}

function checkId(stateId: string) {
  if (typeof stateId !== "string" || !/^\S.{0,511}$/.test(stateId))
    throw new TypeError("Invalid shared state id");
}

function checkRevision(revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new TypeError("Invalid shared state revision");
}

function applyPatch(value: JsonValue, operations: readonly JsonPatchOperation[]) {
  if (operations.length > 1024) throw new TypeError("Too many state operations");
  for (const operation of operations) {
    if (!operation || !["add", "remove", "replace", "move", "copy", "test"].includes(operation.op))
      throw new TypeError("Invalid state operation");
    for (const path of [
      operation.path,
      ...(operation.op === "move" || operation.op === "copy" ? [operation.from] : []),
    ]) {
      if (typeof path !== "string" || (path !== "" && !path.startsWith("/")) ||
          path.length > 4096 || /~(?![01])/.test(path) ||
          path.split("/").some((part) => ["__proto__", "prototype", "constructor"].includes(part)))
        throw new TypeError("Invalid state pointer");
    }
  }
  return patch.applyPatch(
    structuredClone(value),
    structuredClone(operations) as Operation[],
    true,
    true,
    true,
  ).newDocument as JsonValue;
}

function nextSnapshot<T extends JsonValue>(
  current: SharedStateSnapshot<T>,
  event: SharedStateEvent,
): { snapshot: SharedStateSnapshot<T>; conflict?: SharedStateConflict } {
  if (event.stateId !== current.stateId)
    throw new TypeError("Shared state belongs to another stateId");
  checkRevision(event.revision);
  if (event.type === "state.conflict") {
    if (event.revision < current.revision)
      throw new SharedStateConflictError("Stale shared state conflict", current.revision, event.revision);
    return {
      snapshot: current,
      conflict: { revision: event.revision, reason: event.reason },
    };
  }
  if (event.revision <= current.revision) {
    if (event.type === "state.snapshot" || event.type === "state.reset") {
      if (canonical(current.value) !== canonical(event.value) || event.revision !== current.revision)
        throw new SharedStateConflictError("Conflicting shared state revision", current.revision, event.revision);
      return { snapshot: current };
    }
    throw new SharedStateConflictError("Stale shared state delta", current.revision, event.revision);
  }
  if (event.type === "state.delta") {
    if (event.baseRevision !== current.revision)
      throw new SharedStateConflictError("Shared state base revision mismatch", current.revision, event.baseRevision);
    return {
      snapshot: {
        stateId: current.stateId,
        revision: event.revision,
        value: applyPatch(current.value, event.patch) as T,
      },
    };
  }
  return {
    snapshot: {
      stateId: current.stateId,
      revision: event.revision,
      value: structuredClone(event.value) as T,
    },
  };
}

export function sharedStateEventFromRuntime(event: RuntimeStateEvent): SharedStateEvent {
  switch (event.type) {
    case "state.snapshot":
    case "state.reset":
      return { type: event.type, stateId: event.data.stateId, revision: event.data.revision, value: structuredClone(event.data.value) };
    case "state.delta":
      return { type: event.type, stateId: event.data.stateId, baseRevision: event.data.baseRevision, revision: event.data.revision, patch: structuredClone(event.data.patch) };
    case "state.conflict":
      return { type: event.type, stateId: event.data.stateId, revision: event.data.revision, reason: event.data.reason };
  }
}

/** Versioned JSON state with atomic snapshots and conflict-aware patches. */
export function createSharedState<T extends JsonValue>(stateId: string, initial: T, revision = 1) {
  checkId(stateId);
  checkRevision(revision);
  let current: SharedStateSnapshot<T> = {
    stateId,
    revision,
    value: structuredClone(initial),
  };
  let conflict: SharedStateConflict | undefined;
  const listeners = new Set<(snapshot: SharedStateSnapshot<T>, conflict?: SharedStateConflict) => void>();
  const publish = () => {
    const snapshot = structuredClone(current);
    for (const listener of listeners) listener(snapshot, conflict);
  };
  return {
    snapshot(): SharedStateSnapshot<T> {
      return structuredClone(current);
    },
    conflict(): SharedStateConflict | undefined {
      return conflict && structuredClone(conflict);
    },
    apply(event: SharedStateEvent) {
      const next = nextSnapshot(current, event);
      if (next.snapshot !== current) current = next.snapshot;
      conflict = next.conflict;
      publish();
      return structuredClone(current);
    },
    subscribe(listener: (snapshot: SharedStateSnapshot<T>, conflict?: SharedStateConflict) => void) {
      listeners.add(listener);
      listener(structuredClone(current), conflict && structuredClone(conflict));
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
    },
  };
}

export { applyPatch };
