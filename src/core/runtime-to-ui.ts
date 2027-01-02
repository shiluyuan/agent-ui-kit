import type { AgentEvent, DraftEvent, EventType, Payload, RunStatus } from "./types.js";
import { uiEventProfiles } from "./product-profile.js";
import { parseAgentEvent } from "./validation.js";

/** Versioned boundaries between a runtime, a host gateway and the UI Kit. */
export const runtimeEventVersion = 1 as const;
export const runtimeToUiVersion = "runtime-to-ui/1" as const;
export const uiEventVersion = "agent-ui.events/1" as const;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface RuntimePayloads {
  "run.declaration": {
    readonly harnessId?: string;
    readonly transportId?: string;
    readonly providerId?: string;
    readonly modelId?: string;
    readonly reasoningEffort?: string;
    readonly capabilities?: readonly string[];
    readonly supportedSurfaces?: readonly string[];
    readonly supportedInputTypes?: readonly string[];
    readonly supportedOutputTypes?: readonly string[];
  };
  "run.waiting": {
    readonly status: Extract<RunStatus, "waiting_input" | "waiting_approval" | "waiting_children">;
    readonly reason?: string;
  };
  "run.resumed": { readonly fromRunId?: string };
  "run.parent_linked": { readonly parentRunId: string };
  "state.snapshot": {
    readonly stateId: string;
    readonly revision: number;
    readonly value: JsonValue;
  };
  "state.delta": {
    readonly stateId: string;
    readonly baseRevision: number;
    readonly revision: number;
    readonly patch: readonly JsonPatchOperation[];
  };
  "state.reset": {
    readonly stateId: string;
    readonly revision: number;
    readonly value: JsonValue;
  };
  "state.conflict": {
    readonly stateId: string;
    readonly revision: number;
    readonly reason: string;
  };
  "artifact.observed": {
    readonly artifactId: string;
    readonly version: number;
    readonly title: string;
    readonly mediaType: string;
    readonly taskId?: string;
  };
  "artifact.versioned": {
    readonly artifactId: string;
    readonly version: number;
    readonly previousVersion?: number;
  };
  "artifact.preview_available": {
    readonly artifactId: string;
    readonly version: number;
    readonly mediaType: string;
    readonly resourceId: string;
  };
  "resource.created": {
    readonly resourceId: string;
    readonly mediaType: string;
    readonly title?: string;
  };
  "resource.updated": {
    readonly resourceId: string;
    readonly revision: number;
    readonly mediaType?: string;
  };
  "citation.observed": {
    readonly citationId: string;
    readonly resourceId: string;
    readonly label: string;
  };
  "file.changed": {
    readonly path: string;
    readonly changeId: string;
    readonly status: "added" | "modified" | "deleted" | "renamed";
  };
  "surface.opened": SurfaceRuntimePayload;
  "surface.updated": SurfaceRuntimePayload;
  "surface.patch": SurfacePatchPayload;
  "surface.action_requested": SurfaceActionPayload;
  "surface.action_submitted": SurfaceActionPayload;
  "surface.closed": SurfaceLifecyclePayload;
  "surface.expired": SurfaceLifecyclePayload;
  "surface.error": SurfaceErrorPayload;
}

export type RuntimeEventType = EventType | keyof RuntimePayloads;
export type RuntimePayload<T extends RuntimeEventType> = T extends EventType
  ? Payload<T>
  : T extends keyof RuntimePayloads
    ? RuntimePayloads[T]
    : never;

export const runtimeEventNames = Object.freeze([
  ...uiEventProfiles.all,
  "run.waiting",
  "run.resumed",
  "run.parent_linked",
  "run.declaration",
  "state.snapshot",
  "state.delta",
  "state.reset",
  "state.conflict",
  "artifact.observed",
  "artifact.versioned",
  "artifact.preview_available",
  "resource.created",
  "resource.updated",
  "citation.observed",
  "file.changed",
  "surface.opened",
  "surface.updated",
  "surface.patch",
  "surface.action_requested",
  "surface.action_submitted",
  "surface.closed",
  "surface.expired",
  "surface.error",
] as const);
const runtimeEventSet = new Set<string>(runtimeEventNames);
const uiRuntimeEventSet = new Set<string>(uiEventProfiles.all);

export interface RuntimeEventEnvelope<T extends RuntimeEventType = RuntimeEventType> {
  readonly version: typeof runtimeEventVersion;
  readonly id: string;
  readonly sequence: number;
  readonly runtimeSequence: string;
  readonly executionId: string;
  readonly epoch: string;
  readonly sessionId: string;
  readonly runId: string | null;
  readonly createdAt: string;
  readonly type: T;
  readonly data: RuntimePayload<T>;
  readonly harnessId?: string;
  readonly transportId?: string;
}

export type RuntimeEvent = {
  [T in RuntimeEventType]: RuntimeEventEnvelope<T>;
}[RuntimeEventType];

export interface JsonPatchOperation {
  readonly op: "add" | "remove" | "replace" | "move" | "copy" | "test";
  readonly path: string;
  readonly from?: string;
  readonly value?: JsonValue;
}

export interface SurfaceRuntimePayload {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly revision: number;
  readonly tree?: JsonValue;
  readonly data?: JsonValue;
}
export interface SurfacePatchPayload {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly baseRevision: number;
  readonly revision: number;
  readonly target: "tree" | "data";
  readonly patch: readonly JsonPatchOperation[];
}
export interface SurfaceActionPayload {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly revision?: number;
  readonly actionId: string;
  readonly name: string;
  readonly input?: JsonValue;
}
export interface SurfaceLifecyclePayload {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly revision?: number;
  readonly reason?: string;
}
export interface SurfaceErrorPayload {
  readonly surfaceId: string;
  readonly catalogId: string;
  readonly revision?: number;
  readonly code: string;
  readonly message: string;
}

export type RuntimeProjection =
  | { readonly kind: "ui-events"; readonly events: readonly DraftEvent[] }
  | { readonly kind: "state"; readonly event: RuntimeStateEvent }
  | { readonly kind: "surface"; readonly event: RuntimeSurfaceEvent }
  | { readonly kind: "resource"; readonly event: RuntimeResourceEvent };

export type RuntimeStateEvent =
  | Pick<RuntimeEventEnvelope<"state.snapshot">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "state.snapshot" }
  | Pick<RuntimeEventEnvelope<"state.delta">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "state.delta" }
  | Pick<RuntimeEventEnvelope<"state.reset">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "state.reset" }
  | Pick<RuntimeEventEnvelope<"state.conflict">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "state.conflict" };

export type RuntimeSurfaceEvent =
  | Pick<RuntimeEventEnvelope<"surface.opened">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.opened" }
  | Pick<RuntimeEventEnvelope<"surface.updated">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.updated" }
  | Pick<RuntimeEventEnvelope<"surface.patch">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.patch" }
  | Pick<RuntimeEventEnvelope<"surface.action_requested">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.action_requested" }
  | Pick<RuntimeEventEnvelope<"surface.action_submitted">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.action_submitted" }
  | Pick<RuntimeEventEnvelope<"surface.closed">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.closed" }
  | Pick<RuntimeEventEnvelope<"surface.expired">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.expired" }
  | Pick<RuntimeEventEnvelope<"surface.error">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "surface.error" };

export type RuntimeResourceEvent =
  | Pick<RuntimeEventEnvelope<"artifact.observed">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "artifact.observed" }
  | Pick<RuntimeEventEnvelope<"artifact.versioned">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "artifact.versioned" }
  | Pick<RuntimeEventEnvelope<"artifact.preview_available">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "artifact.preview_available" }
  | Pick<RuntimeEventEnvelope<"resource.created">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "resource.created" }
  | Pick<RuntimeEventEnvelope<"resource.updated">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "resource.updated" }
  | Pick<RuntimeEventEnvelope<"citation.observed">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "citation.observed" }
  | Pick<RuntimeEventEnvelope<"file.changed">, "id" | "sequence" | "sessionId" | "runId" | "createdAt" | "data"> & { readonly type: "file.changed" };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value));
}

function json(value: unknown, depth = 0): value is JsonValue {
  if (depth > 32) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 4096 && value.every((item) => json(item, depth + 1));
  return object(value) && Object.keys(value).length <= 4096 &&
    Object.entries(value).every(([key, item]) => !["__proto__", "prototype", "constructor"].includes(key) && json(item, depth + 1));
}

function text(value: unknown, label: string, max = 512): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new TypeError("Invalid runtime event " + label);
}

function positive(value: unknown, label: string) {
  if (!Number.isSafeInteger(value) || (value as number) < 1)
    throw new TypeError("Invalid runtime event " + label);
}

function strings(value: unknown, label: string, max = 128) {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 512 || value.some((item) => {
    try { text(item, label, max); return false; } catch { return true; }
  }) || new Set(value).size !== value.length)
    throw new TypeError("Invalid runtime event " + label);
}

function pointer(value: unknown, label: string) {
  if (typeof value !== "string" || value.length > 4096 || (value !== "" && !value.startsWith("/")) ||
      /~(?![01])/.test(value) || value.split("/").some((part) => ["__proto__", "prototype", "constructor"].includes(part)))
    throw new TypeError("Invalid runtime event " + label);
}

function assertPatch(value: unknown) {
  if (!Array.isArray(value) || value.length > 1024) throw new TypeError("Invalid runtime event patch");
  for (const item of value) {
    if (!object(item) || !["add", "remove", "replace", "move", "copy", "test"].includes(String(item.op)))
      throw new TypeError("Invalid runtime event patch");
    pointer(item.path, "patch path");
    if ((item.op === "move" || item.op === "copy")) pointer(item.from, "patch from");
    if (item.value !== undefined && !json(item.value)) throw new TypeError("Invalid runtime event patch value");
  }
}

function assertRuntimePayload(type: RuntimeEventType, data: Record<string, unknown>) {
  switch (type) {
    case "run.waiting":
      if (!["waiting_input", "waiting_approval", "waiting_children"].includes(String(data.status))) throw new TypeError("Invalid runtime event status");
      if (data.reason !== undefined) text(data.reason, "reason", 4096);
      return;
    case "run.resumed":
      if (data.fromRunId !== undefined) text(data.fromRunId, "fromRunId");
      return;
    case "run.parent_linked":
      text(data.parentRunId, "parentRunId");
      return;
    case "run.declaration":
      for (const key of ["harnessId", "transportId", "providerId", "modelId", "reasoningEffort"])
        if (data[key] !== undefined) text(data[key], key);
      strings(data.capabilities, "capabilities");
      strings(data.supportedSurfaces, "supportedSurfaces");
      strings(data.supportedInputTypes, "supportedInputTypes");
      strings(data.supportedOutputTypes, "supportedOutputTypes");
      return;
    case "state.snapshot":
    case "state.reset":
      text(data.stateId, "stateId");
      positive(data.revision, "revision");
      if (!json(data.value)) throw new TypeError("Invalid runtime event state value");
      return;
    case "state.delta":
      text(data.stateId, "stateId");
      positive(data.baseRevision, "baseRevision");
      positive(data.revision, "revision");
      assertPatch(data.patch);
      return;
    case "state.conflict":
      text(data.stateId, "stateId");
      positive(data.revision, "revision");
      text(data.reason, "reason", 4096);
      return;
    case "artifact.observed":
      text(data.artifactId, "artifactId"); positive(data.version, "version");
      text(data.title, "title", 4096); text(data.mediaType, "mediaType");
      if (data.taskId !== undefined) text(data.taskId, "taskId");
      return;
    case "artifact.versioned":
      text(data.artifactId, "artifactId"); positive(data.version, "version");
      if (data.previousVersion !== undefined) positive(data.previousVersion, "previousVersion");
      return;
    case "artifact.preview_available":
      text(data.artifactId, "artifactId"); positive(data.version, "version");
      text(data.mediaType, "mediaType"); text(data.resourceId, "resourceId");
      return;
    case "resource.created":
      text(data.resourceId, "resourceId"); text(data.mediaType, "mediaType");
      if (data.title !== undefined) text(data.title, "title", 4096);
      return;
    case "resource.updated":
      text(data.resourceId, "resourceId"); positive(data.revision, "revision");
      if (data.mediaType !== undefined) text(data.mediaType, "mediaType");
      return;
    case "citation.observed":
      text(data.citationId, "citationId"); text(data.resourceId, "resourceId"); text(data.label, "label", 4096);
      return;
    case "file.changed":
      text(data.path, "path", 4096); text(data.changeId, "changeId");
      if (!["added", "modified", "deleted", "renamed"].includes(String(data.status))) throw new TypeError("Invalid runtime event file status");
      return;
    case "surface.opened":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId"); positive(data.revision, "revision");
      if (!json(data.tree)) throw new TypeError("Invalid runtime event surface tree");
      if (data.data !== undefined && !json(data.data)) throw new TypeError("Invalid runtime event surface data");
      return;
    case "surface.updated":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId"); positive(data.revision, "revision");
      if (data.tree !== undefined && !json(data.tree)) throw new TypeError("Invalid runtime event surface tree");
      if (data.data !== undefined && !json(data.data)) throw new TypeError("Invalid runtime event surface data");
      return;
    case "surface.patch":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId"); positive(data.baseRevision, "baseRevision"); positive(data.revision, "revision");
      if (data.target !== "tree" && data.target !== "data") throw new TypeError("Invalid runtime event surface target");
      assertPatch(data.patch);
      return;
    case "surface.action_requested":
    case "surface.action_submitted":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId"); text(data.actionId, "actionId"); text(data.name, "action name");
      if (data.revision !== undefined) positive(data.revision, "revision");
      if (data.input !== undefined && !json(data.input)) throw new TypeError("Invalid runtime event action input");
      return;
    case "surface.closed":
    case "surface.expired":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId");
      if (data.revision !== undefined) positive(data.revision, "revision");
      if (data.reason !== undefined) text(data.reason, "reason", 4096);
      return;
    case "surface.error":
      text(data.surfaceId, "surfaceId"); text(data.catalogId, "catalogId"); text(data.code, "code"); text(data.message, "message", 4096);
      if (data.revision !== undefined) positive(data.revision, "revision");
      return;
  }
}

/** Validate the transport envelope before an adapter touches runtime data. */
export function assertRuntimeEvent(value: unknown): asserts value is RuntimeEvent {
  if (!object(value)) throw new TypeError("Runtime event must be an object");
  const input = value as Record<string, unknown>;
  const required = ["id", "executionId", "epoch", "runtimeSequence", "sessionId", "createdAt", "type", "data"];
  const allowed = new Set(["version", "id", "sequence", "runtimeSequence", "executionId", "epoch", "sessionId", "runId", "createdAt", "type", "data", "harnessId", "transportId"]);
  if (input.version !== runtimeEventVersion || input.runId === undefined ||
      required.some((key) => !(key in input)) || Object.keys(input).some((key) => !allowed.has(key)))
    throw new TypeError("Invalid runtime-to-ui envelope");
  for (const key of ["id", "executionId", "epoch", "runtimeSequence", "sessionId", "createdAt", "type"]) {
    if (typeof input[key] !== "string" || !input[key].trim())
      throw new TypeError("Invalid runtime event " + key);
  }
  if (!runtimeEventSet.has(input.type as string))
    throw new TypeError("Unknown runtime event type");
  positive(input.sequence, "sequence");
  if (Number.isNaN(Date.parse(input.createdAt as string)))
    throw new TypeError("Invalid runtime event createdAt");
  if (input.runId !== null && (typeof input.runId !== "string" || !input.runId.trim()))
    throw new TypeError("Invalid runtime runId");
  for (const key of ["harnessId", "transportId"])
    if (input[key] !== undefined && (typeof input[key] !== "string" || !input[key].trim()))
      throw new TypeError("Invalid runtime event " + key);
  if (!object(input.data)) throw new TypeError("Invalid runtime event data");
  if (uiRuntimeEventSet.has(input.type as string)) {
    // Reuse the public event schema so a Runtime envelope cannot smuggle an
    // invalid UI payload through the projection boundary.
    parseAgentEvent({
      version: 1,
      id: input.id,
      sequence: input.sequence,
      sessionId: input.sessionId,
      runId: input.runId,
      createdAt: input.createdAt,
      type: input.type,
      data: input.data,
    });
  } else {
    assertRuntimePayload(input.type as RuntimeEventType, input.data);
  }
}

function draft<T extends EventType>(runId: string | null, type: T, data: Payload<T>): DraftEvent<T> {
  return { runId, type, data } as DraftEvent<T>;
}

/** Project canonical runtime facts without letting renderer code read vendor frames. */
export function projectRuntimeEvent(event: RuntimeEvent): RuntimeProjection {
  assertRuntimeEvent(event);
  const base = {
    id: event.id,
    sequence: event.sequence,
    sessionId: event.sessionId,
    runId: event.runId,
    createdAt: event.createdAt,
  } as const;
  switch (event.type) {
    case "run.waiting":
      return { kind: "ui-events", events: [draft(event.runId, "run.status", {
        status: event.data.status,
        ...(event.data.reason ? { error: event.data.reason } : {}),
      })] };
    case "run.resumed":
      return { kind: "ui-events", events: [draft(event.runId, "run.status", { status: "running" })] };
    case "run.parent_linked":
      return { kind: "ui-events", events: [draft(event.runId, "run.started", {
        parentRunId: event.data.parentRunId,
      })] };
    case "run.declaration":
      if (!event.runId) throw new TypeError("Run declaration requires a runId");
      return { kind: "ui-events", events: [draft(event.runId, "run.capabilities", {
        enabled: [...(event.data.capabilities ?? [])],
        ...(event.data.harnessId ? { harnessId: event.data.harnessId } : {}),
        ...(event.data.transportId ? { transportId: event.data.transportId } : {}),
        ...(event.data.providerId ? { providerId: event.data.providerId } : {}),
        ...(event.data.modelId ? { modelId: event.data.modelId } : {}),
        ...(event.data.reasoningEffort ? { reasoningEffort: event.data.reasoningEffort } : {}),
        ...(event.data.supportedSurfaces ? { supportedSurfaces: [...event.data.supportedSurfaces] } : {}),
        ...(event.data.supportedInputTypes ? { supportedInputTypes: [...event.data.supportedInputTypes] } : {}),
        ...(event.data.supportedOutputTypes ? { supportedOutputTypes: [...event.data.supportedOutputTypes] } : {}),
      })] };
    case "state.snapshot":
    case "state.delta":
    case "state.reset":
    case "state.conflict":
      return { kind: "state", event: { ...base, type: event.type, data: event.data } as RuntimeStateEvent };
    case "surface.opened":
    case "surface.updated":
    case "surface.patch":
    case "surface.action_requested":
    case "surface.action_submitted":
    case "surface.closed":
    case "surface.expired":
    case "surface.error":
      return { kind: "surface", event: { ...base, type: event.type, data: event.data } as RuntimeSurfaceEvent };
    case "artifact.observed":
    case "artifact.versioned":
    case "artifact.preview_available":
    case "resource.created":
    case "resource.updated":
    case "citation.observed":
    case "file.changed":
      return { kind: "resource", event: { ...base, type: event.type, data: event.data } as RuntimeResourceEvent };
    default:
      return {
        kind: "ui-events",
        events: [draft(event.runId, event.type as EventType, event.data as Payload<EventType>)],
      };
  }
}

/**
 * Materialize the public lane of a runtime projection as reducer-ready events.
 *
 * Runtime projections intentionally expose drafts so a Host can attach its own
 * authorization and persistence envelope. When the runtime envelope itself is
 * the authorized source, this helper preserves its identity, sequence, scope
 * and timestamp and validates the resulting `agent-ui.events/1` frame before it
 * reaches the reducer. State, Surface and Resource lanes remain independent.
 */
export function materializeRuntimeUiEvents(
  event: RuntimeEvent,
  projection: RuntimeProjection = projectRuntimeEvent(event),
): AgentEvent[] {
  assertRuntimeEvent(event);
  if (projection.kind !== "ui-events") return [];
  return projection.events.map((draft, index) => {
    // A projection currently emits one public event. Keep a deterministic
    // suffix for future fan-out while retaining the runtime id for the common
    // one-to-one case.
    const id = index === 0 ? event.id : `${event.id}:${index}`;
    const sequence = event.sequence + index;
    return parseAgentEvent({
      version: 1,
      id,
      sequence,
      sessionId: event.sessionId,
      runId: draft.runId,
      createdAt: event.createdAt,
      type: draft.type,
      data: draft.data,
    });
  });
}
