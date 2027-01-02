import patch, { type Operation } from "fast-json-patch";
import { canonical } from "../core/validation.js";
import type { JsonValue } from "../core/runtime-to-ui.js";
import type { RuntimePayloads, RuntimeSurfaceEvent } from "../core/runtime-to-ui.js";
import type { SurfaceCatalog } from "./catalog.js";
import type {
  SurfaceEnvelope,
  SurfaceEvent,
  SurfaceEventData,
  SurfaceLimits,
  SurfaceNode,
  SurfaceState,
} from "./types.js";

export class SurfaceRuntimeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SurfaceRuntimeError";
    this.code = code;
  }
}

function surfaceObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value));
}

function jsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > 32) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 4096 && value.every((item) => jsonValue(item, depth + 1));
  return surfaceObject(value) && Object.keys(value).length <= 4096 &&
    Object.entries(value).every(([key, item]) =>
      !["__proto__", "prototype", "constructor"].includes(key) && jsonValue(item, depth + 1));
}

/** Validate the common envelope before a parser hands a frame to a host. */
export function assertSurfaceEnvelope(value: unknown): asserts value is SurfaceEvent {
  if (!surfaceObject(value)) throw new SurfaceRuntimeError("invalid_event", "Surface event must be an object");
  const event = value as Record<string, unknown>;
  const allowed = new Set(["version", "id", "sequence", "sessionId", "runId", "surfaceId", "catalogId", "revision", "createdAt", "type", "data"]);
  if (Object.keys(event).some((key) => !allowed.has(key)))
    throw new SurfaceRuntimeError("invalid_event", "Unknown surface event field");
  for (const field of ["id", "sessionId", "surfaceId", "catalogId", "createdAt", "type"]) {
    if (typeof event[field] !== "string" || !event[field].trim())
      throw new SurfaceRuntimeError("invalid_event", "Invalid surface " + field);
  }
  if (
    event.version !== 1 ||
    event.runId === undefined ||
    !surfaceObject(event.data) ||
    !Number.isSafeInteger(event.sequence) ||
    (event.sequence as number) < 1 ||
    !Number.isSafeInteger(event.revision) ||
    (event.revision as number) < 1 ||
    ![
      "surface.opened",
      "surface.updated",
      "surface.patch",
      "surface.action_requested",
      "surface.action_submitted",
      "surface.closed",
      "surface.expired",
      "surface.error",
    ].includes(event.type as string)
  )
    throw new SurfaceRuntimeError("invalid_event", "Invalid surface event envelope");
  if (event.runId !== null && (typeof event.runId !== "string" || !event.runId.trim()))
    throw new SurfaceRuntimeError("invalid_event", "Invalid surface runId");
  if (Number.isNaN(Date.parse(event.createdAt as string)))
    throw new SurfaceRuntimeError("invalid_event", "Invalid surface createdAt");
}

export function surfaceEventFromRuntime(event: RuntimeSurfaceEvent): SurfaceEvent {
  const data = event.data;
  const base = {
    version: 1 as const,
    id: event.id,
    sequence: event.sequence,
    sessionId: event.sessionId,
    runId: event.runId,
    surfaceId: data.surfaceId,
    catalogId: data.catalogId,
    createdAt: event.createdAt,
  };
  switch (event.type) {
    case "surface.opened":
      {
        const opened = data as RuntimePayloads["surface.opened"];
        if (!opened.tree || typeof opened.tree !== "object" || Array.isArray(opened.tree))
        throw new SurfaceRuntimeError("invalid_event", "Surface open event has no tree");
        return { ...base, revision: opened.revision, type: event.type, data: { tree: opened.tree as unknown as SurfaceNode, ...(opened.data === undefined ? {} : { data: opened.data }) } };
      }
    case "surface.updated":
      {
        const updated = data as RuntimePayloads["surface.updated"];
        return { ...base, revision: updated.revision, type: event.type, data: { ...(updated.tree && typeof updated.tree === "object" && !Array.isArray(updated.tree) ? { tree: updated.tree as unknown as SurfaceNode } : {}), ...(updated.data === undefined ? {} : { data: updated.data }) } };
      }
    case "surface.patch":
      {
        const delta = data as RuntimePayloads["surface.patch"];
        return { ...base, revision: delta.revision, type: event.type, data: { baseRevision: delta.baseRevision, target: delta.target, patch: structuredClone(delta.patch) as Operation[] } };
      }
    case "surface.action_requested":
    case "surface.action_submitted":
      {
        const action = data as RuntimePayloads["surface.action_requested"];
        return { ...base, revision: action.revision ?? 1, type: event.type, data: { actionId: action.actionId, name: action.name, ...(action.input === undefined ? {} : { input: action.input }) } };
      }
    case "surface.closed":
    case "surface.expired":
      {
        const lifecycle = data as RuntimePayloads["surface.closed"];
        return { ...base, revision: lifecycle.revision ?? 1, type: event.type, data: lifecycle.reason === undefined ? {} : { reason: lifecycle.reason } };
      }
    case "surface.error":
      {
        const error = data as RuntimePayloads["surface.error"];
        return { ...base, revision: error.revision ?? 1, type: event.type, data: { code: error.code, message: error.message } };
      }
  }
}

const defaults: Required<SurfaceLimits> = {
  maxDepth: 16,
  maxNodes: 512,
  maxBytes: 1024 * 1024,
  maxPatchOperations: 1024,
};

function assertId(value: unknown, label: string) {
  if (typeof value !== "string" || !/^\S.{0,511}$/.test(value) || /[\u0000-\u001f\u007f]/.test(value))
    throw new SurfaceRuntimeError("invalid_id", "Invalid surface " + label);
}

function checkRevision(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new SurfaceRuntimeError("invalid_revision", "Invalid surface revision");
}

function validatePatch(operations: readonly Operation[], limit: number) {
  if (operations.length > limit) throw new SurfaceRuntimeError("patch_limit", "Surface patch is too large");
  for (const operation of operations) {
    if (!operation || !["add", "remove", "replace", "move", "copy", "test"].includes(operation.op))
      throw new SurfaceRuntimeError("invalid_patch", "Unsupported surface patch operation");
    for (const pointer of [operation.path, ...(operation.op === "move" || operation.op === "copy" ? [operation.from] : [])]) {
      if (typeof pointer !== "string" || (pointer !== "" && !pointer.startsWith("/")) ||
          pointer.length > 4096 || /~(?![01])/.test(pointer) ||
          pointer.split("/").some((part) => ["__proto__", "prototype", "constructor"].includes(part)))
        throw new SurfaceRuntimeError("invalid_patch", "Unsafe surface pointer");
    }
  }
}

function applySafePatch(value: JsonValue, operations: readonly Operation[], limit: number) {
  validatePatch(operations, limit);
  try {
    return patch.applyPatch(structuredClone(value), structuredClone(operations), true, true, true).newDocument as JsonValue;
  } catch {
    throw new SurfaceRuntimeError("invalid_patch", "Surface patch could not be applied");
  }
}

function validateTree(
  tree: unknown,
  catalog: SurfaceCatalog,
  limits: Required<SurfaceLimits>,
): asserts tree is SurfaceNode {
  let count = 0;
  const ids = new Set<string>();
  const visit = (node: unknown, depth: number) => {
    if (!surfaceObject(node))
      throw new SurfaceRuntimeError("invalid_tree", "Surface node must be an object");
    count++;
    if (count > limits.maxNodes || depth > limits.maxDepth)
      throw new SurfaceRuntimeError("surface_limit", "Surface tree exceeds its limits");
    assertId(node.id, "node id");
    const nodeId = node.id as string;
    if (ids.has(nodeId)) throw new SurfaceRuntimeError("duplicate_node", "Surface node IDs must be unique");
    ids.add(nodeId);
    if (typeof node.component !== "string" || !catalog.components.has(node.component))
      throw new SurfaceRuntimeError("unknown_component", "Surface component is not registered");
    const componentName = node.component as string;
    const definition = catalog.components.get(componentName)!;
    const props = node.props === undefined ? {} : node.props;
    if (!surfaceObject(props) ||
        Object.keys(props).some((key) => ["__proto__", "prototype", "constructor"].includes(key)))
      throw new SurfaceRuntimeError("invalid_props", "Surface props must be a safe object");
    if (!jsonValue(props))
      throw new SurfaceRuntimeError("invalid_props", "Surface props must be JSON");
    if (definition.validateProps) {
      try {
        if (!definition.validateProps(props))
          throw new SurfaceRuntimeError("invalid_props", "Surface props failed catalog validation");
      } catch (error) {
        if (error instanceof SurfaceRuntimeError) throw error;
        throw new SurfaceRuntimeError("invalid_props", "Surface props failed catalog validation");
      }
    }
    if (node.children !== undefined && !Array.isArray(node.children))
      throw new SurfaceRuntimeError("invalid_children", "Surface children must be an array");
    if (node.children && !definition.acceptsChildren)
      throw new SurfaceRuntimeError("invalid_children", "Surface component does not accept children");
    if (node.children) {
      for (const child of node.children) {
        visit(child, depth + 1);
      }
    }
  };
  visit(tree, 0);
  if (new TextEncoder().encode(JSON.stringify(tree)).byteLength > limits.maxBytes)
    throw new SurfaceRuntimeError("surface_limit", "Surface tree exceeds its byte limit");
}

function validateData(value: JsonValue | null | undefined, limits: Required<SurfaceLimits>) {
  if (value !== undefined && !jsonValue(value))
    throw new SurfaceRuntimeError("invalid_data", "Surface data must be JSON");
  if (value !== undefined && new TextEncoder().encode(JSON.stringify(value)).byteLength > limits.maxBytes)
    throw new SurfaceRuntimeError("surface_limit", "Surface data exceeds its byte limit");
}

function sameRevision(
  current: SurfaceState,
  revision: number,
  tree: unknown,
  data: unknown = current.data,
) {
  if (
    revision !== current.revision ||
    canonical(tree) !== canonical(current.tree) ||
    canonical(data) !== canonical(current.data)
  )
    throw new SurfaceRuntimeError("revision_conflict", "Surface revision already exists with different content");
}

export interface SurfaceRuntimeOptions {
  readonly catalog: SurfaceCatalog;
  readonly limits?: SurfaceLimits;
  readonly sessionId?: string;
  readonly runId?: string | null;
}

/** A framework-independent surface store. It validates trees and never executes actions. */
export function createSurfaceRuntime(options: SurfaceRuntimeOptions) {
  const limits = { ...defaults, ...options.limits };
  let current: SurfaceState | undefined;
  let lastSequence = 0;
  const seen = new Map<string, string>();
  const listeners = new Set<(state: SurfaceState) => void>();
  const publish = () => {
    if (current) for (const listener of listeners) listener(structuredClone(current));
  };
  function requireCurrent(event: SurfaceEnvelope) {
    if (!current) throw new SurfaceRuntimeError("surface_missing", "Surface has not been opened");
    if (event.surfaceId !== current.surfaceId || event.sessionId !== current.sessionId ||
        event.catalogId !== current.catalogId || event.runId !== current.runId)
      throw new SurfaceRuntimeError("scope_mismatch", "Surface event belongs to another scope");
    return current;
  }
  function apply(event: SurfaceEvent): SurfaceState {
    assertSurfaceEnvelope(event);
    const digest = canonical(event);
    const previous = seen.get(event.id);
    if (previous) {
      if (previous !== digest) throw new SurfaceRuntimeError("event_conflict", "Surface event ID was reused");
      if (!current) throw new SurfaceRuntimeError("surface_missing", "Duplicate surface event has no state");
      return structuredClone(current);
    }
    if (event.sequence <= lastSequence)
      throw new SurfaceRuntimeError("sequence_conflict", "Surface event sequence is not increasing");
    assertId(event.id, "event id");
    assertId(event.sessionId, "session id");
    assertId(event.surfaceId, "surface id");
    assertId(event.catalogId, "catalog id");
    checkRevision(event.revision);
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 1)
      throw new SurfaceRuntimeError("invalid_event", "Invalid surface sequence");
    if (event.type === "surface.opened") {
      if (current) {
        if (event.surfaceId !== current.surfaceId || event.sessionId !== current.sessionId ||
            event.catalogId !== current.catalogId || event.runId !== current.runId)
          throw new SurfaceRuntimeError("scope_mismatch", "Surface open event belongs to another scope");
        if (event.revision === current.revision) {
          sameRevision(current, event.revision, event.data.tree, event.data.data);
          seen.set(event.id, digest);
          lastSequence = event.sequence;
          return structuredClone(current);
        }
        throw new SurfaceRuntimeError("surface_exists", "Surface is already open");
      }
      if (options.sessionId && options.sessionId !== event.sessionId)
        throw new SurfaceRuntimeError("scope_mismatch", "Surface session is not authorized");
      if (options.runId !== undefined && options.runId !== event.runId)
        throw new SurfaceRuntimeError("scope_mismatch", "Surface run is not authorized");
      if (event.catalogId !== options.catalog.id)
        throw new SurfaceRuntimeError("scope_mismatch", "Surface catalog is not authorized");
      validateTree(event.data.tree, options.catalog, limits);
      validateData(event.data.data, limits);
      current = {
        version: 1,
        surfaceId: event.surfaceId,
        sessionId: event.sessionId,
        runId: event.runId,
        catalogId: event.catalogId,
        revision: event.revision,
        status: "open",
        tree: structuredClone(event.data.tree),
        data: structuredClone(event.data.data ?? null),
      };
      publish();
      seen.set(event.id, digest);
      lastSequence = event.sequence;
      return structuredClone(current);
    }
    const state = requireCurrent(event);
    if (state.status !== "open" && !["surface.closed", "surface.expired", "surface.error"].includes(event.type))
      throw new SurfaceRuntimeError("surface_closed", "Surface is no longer open");
    if (event.type === "surface.updated") {
      if (event.revision <= state.revision) {
        sameRevision(state, event.revision, event.data.tree ?? state.tree, event.data.data ?? state.data);
        seen.set(event.id, digest);
        lastSequence = event.sequence;
        return structuredClone(state);
      }
      if (event.data.tree !== undefined) validateTree(event.data.tree, options.catalog, limits);
      if (event.data.data !== undefined) validateData(event.data.data, limits);
      current = {
        ...state,
        revision: event.revision,
        tree: structuredClone(event.data.tree ?? state.tree),
        data: structuredClone("data" in event.data ? event.data.data ?? null : state.data),
      };
    } else if (event.type === "surface.patch") {
      if (event.data.baseRevision !== state.revision)
        throw new SurfaceRuntimeError("revision_conflict", "Surface patch base revision does not match");
      if (event.revision <= state.revision)
        throw new SurfaceRuntimeError("revision_conflict", "Surface patch revision is not newer");
      if (event.data.target !== "tree" && event.data.target !== "data")
        throw new SurfaceRuntimeError("invalid_patch", "Surface patch target is invalid");
      const target = event.data.target === "tree" ? state.tree : state.data;
      if (target === null) throw new SurfaceRuntimeError("invalid_patch", "Cannot patch an empty surface value");
      const value = applySafePatch(target as JsonValue, event.data.patch, limits.maxPatchOperations);
      if (event.data.target === "tree") validateTree(value as unknown as SurfaceNode, options.catalog, limits);
      if (event.data.target === "data") validateData(value, limits);
      current = { ...state, revision: event.revision, ...(event.data.target === "tree" ? { tree: value as unknown as SurfaceNode } : { data: value }) };
    } else if (event.type === "surface.action_requested" || event.type === "surface.action_submitted") {
      assertId(event.data.actionId, "action id");
      assertId(event.data.name, "action name");
      if (event.revision !== state.revision)
        throw new SurfaceRuntimeError("revision_conflict", "Surface action revision does not match");
      validateData(event.data.input, limits);
      current = { ...state, lastAction: { ...event.data, type: event.type === "surface.action_requested" ? "requested" : "submitted" } };
    } else if (event.type === "surface.closed" || event.type === "surface.expired") {
      current = { ...state, revision: Math.max(state.revision, event.revision), status: event.type === "surface.closed" ? "closed" : "expired" };
    } else if (event.type === "surface.error") {
      assertId(event.data.code, "error code");
      current = { ...state, revision: Math.max(state.revision, event.revision), status: "error", error: structuredClone(event.data) };
    } else {
      throw new SurfaceRuntimeError("invalid_event", "Unsupported surface event");
    }
    seen.set(event.id, digest);
    if (seen.size > 4096) seen.delete(seen.keys().next().value!);
    lastSequence = event.sequence;
    publish();
    return structuredClone(current!);
  }
  function restore(snapshot: SurfaceState, sequence = snapshot.revision) {
    if (!surfaceObject(snapshot) || snapshot.version !== 1)
      throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface snapshot");
    assertId(snapshot.surfaceId, "surface id");
    assertId(snapshot.sessionId, "session id");
    assertId(snapshot.catalogId, "catalog id");
    checkRevision(snapshot.revision);
    if (!Number.isSafeInteger(sequence) || sequence < 0)
      throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface sequence");
    if (snapshot.catalogId !== options.catalog.id)
      throw new SurfaceRuntimeError("scope_mismatch", "Surface snapshot catalog is not authorized");
    if (options.sessionId && options.sessionId !== snapshot.sessionId)
      throw new SurfaceRuntimeError("scope_mismatch", "Surface snapshot session is not authorized");
    if (options.runId !== undefined && options.runId !== snapshot.runId)
      throw new SurfaceRuntimeError("scope_mismatch", "Surface snapshot run is not authorized");
    if (!snapshot.tree)
      throw new SurfaceRuntimeError("invalid_snapshot", "Surface snapshot has no tree");
    validateTree(snapshot.tree, options.catalog, limits);
    validateData(snapshot.data, limits);
    if (!["open", "closed", "expired", "error"].includes(snapshot.status))
      throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface status");
    if (snapshot.lastAction !== undefined) {
      if (!surfaceObject(snapshot.lastAction) ||
          !["requested", "submitted"].includes(String(snapshot.lastAction.type)))
        throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface action");
      assertId(snapshot.lastAction.actionId, "action id");
      assertId(snapshot.lastAction.name, "action name");
      validateData(snapshot.lastAction.input, limits);
    }
    if (snapshot.error !== undefined) {
      if (!surfaceObject(snapshot.error))
        throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface error");
      assertId(snapshot.error.code, "error code");
      if (typeof snapshot.error.message !== "string" || snapshot.error.message.length > 4096)
        throw new SurfaceRuntimeError("invalid_snapshot", "Invalid surface error message");
    }
    current = structuredClone(snapshot);
    lastSequence = sequence;
    seen.clear();
    publish();
    return structuredClone(current);
  }
  function reset() {
    current = undefined;
    lastSequence = 0;
    seen.clear();
  }
  return {
    apply,
    restore,
    reset,
    snapshot: () => (current ? structuredClone(current) : undefined),
    subscribe(listener: (state: SurfaceState) => void) {
      listeners.add(listener);
      if (current) listener(structuredClone(current));
      return () => listeners.delete(listener);
    },
    dispose() {
      listeners.clear();
      reset();
    },
  };
}
