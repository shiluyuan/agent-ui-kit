import { basicCatalog } from "../../a2ui.js";
import { a2uiBasicSurfaceCatalog } from "../../../surfaces/catalog.js";
import {
  createSurfaceRuntime,
  type SurfaceRuntimeOptions,
} from "../../../surfaces/runtime.js";
import type { JsonValue } from "../../../core/runtime-to-ui.js";
import type {
  SurfaceEnvelope,
  SurfaceEventData,
  SurfaceEventType,
  SurfaceNode,
  SurfaceState,
} from "../../../surfaces/types.js";

type RawComponent = {
  readonly id: string;
  readonly component: string;
  readonly children?: readonly (string | { readonly id: string })[];
  readonly [key: string]: unknown;
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value));
}

function id(value: unknown, label: string) {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value))
    throw new TypeError("Invalid A2UI " + label);
  return value;
}

function json(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(json);
  return object(value) && Object.values(value).every(json);
}

function makeNode(
  idValue: string,
  components: ReadonlyMap<string, RawComponent>,
  stack: Set<string>,
): SurfaceNode {
  if (stack.has(idValue)) throw new TypeError("Cyclic A2UI component tree");
  const raw = components.get(idValue);
  if (!raw) throw new TypeError("Missing A2UI child " + idValue);
  stack.add(idValue);
  const children = raw.children?.map((child) =>
    makeNode(typeof child === "string" ? child : id(child.id, "child id"), components, stack),
  );
  stack.delete(idValue);
  const props: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "id" || key === "component" || key === "children") continue;
    if (!json(value)) throw new TypeError("A2UI props must be JSON");
    props[key] = structuredClone(value) as JsonValue;
  }
  return {
    id: idValue,
    component: raw.component,
    ...(Object.keys(props).length ? { props } : {}),
    ...(children?.length ? { children } : {}),
  };
}

export interface A2UiSurfaceRuntimeOptions extends Omit<SurfaceRuntimeOptions, "catalog"> {
  readonly surfaceId?: string;
  readonly catalog?: SurfaceRuntimeOptions["catalog"];
  readonly now?: () => string;
}

/** Convert A2UI Basic Catalog operations into the versioned Surface Runtime. */
export function createA2UiSurfaceRuntime(options: A2UiSurfaceRuntimeOptions) {
  const catalog = options.catalog ?? a2uiBasicSurfaceCatalog;
  const runtime = createSurfaceRuntime({ ...options, catalog });
  const components = new Map<string, RawComponent>();
  let rootChildren: string[] = [];
  let active = false;
  let sequence = 0;
  let revision = 0;
  const now = options.now ?? (() => new Date().toISOString());
  const envelope = <T extends SurfaceEventType>(type: T, data: SurfaceEventData[T], eventSequence = sequence + 1, eventRevision = revision + 1): SurfaceEnvelope<T> => ({
    version: 1 as const,
    id: "a2ui:" + String(eventSequence),
    sequence: eventSequence,
    sessionId: options.sessionId ?? "a2ui-session",
    runId: options.runId ?? null,
    surfaceId: options.surfaceId ?? "a2ui-surface",
    catalogId: catalog.id,
    revision: eventRevision,
    createdAt: now(),
    type,
    data,
  }) as SurfaceEnvelope<T>;
  const tree = (sourceChildren = rootChildren, sourceComponents = components) => ({
    id: "root",
    component: "Column",
    children: sourceChildren.map((child) => makeNode(child, sourceComponents, new Set<string>())),
  } satisfies SurfaceNode);
  function requireActive() {
    if (!active) throw new Error("A2UI surface is not active");
    return runtime.snapshot()!;
  }
  function apply(input: unknown): SurfaceState {
    if (!object(input)) throw new TypeError("Invalid A2UI envelope");
    if (input.version !== "1.0") throw new TypeError("Unsupported A2UI version");
    const operations = Object.keys(input).filter((key) => key !== "version");
    if (operations.length !== 1) throw new TypeError("A2UI envelope must contain one operation");
    const operation = operations[0];
    const value = input[operation];
    if (!object(value)) throw new TypeError("Invalid A2UI operation");
    if (operation === "createSurface") {
      if (active) throw new Error("A2UI surface is already active");
      const expectedSurfaceId = options.surfaceId ?? value.surfaceId;
      const expectedCatalogIds = catalog.id === "basic" ? ["basic", basicCatalog] : [catalog.id];
      if (typeof expectedSurfaceId !== "string" || value.surfaceId !== expectedSurfaceId || !expectedCatalogIds.includes(String(value.catalogId)))
        throw new Error("A2UI surface scope mismatch");
      components.clear();
      rootChildren = [];
      const event = envelope("surface.opened", { tree: tree(), data: {} }, 1, 1);
      const result = runtime.apply(event);
      active = true;
      sequence = 1;
      revision = 1;
      return result;
    }
    const current = requireActive();
    if (operation === "updateComponents") {
      if (value.surfaceId !== current.surfaceId)
        throw new Error("A2UI surface scope mismatch");
      if (!Array.isArray(value.components) || value.components.length > 512)
        throw new TypeError("Invalid A2UI components");
      const nextComponents = new Map(components);
      let nextRootChildren = [...rootChildren];
      const batchIds = new Set<string>();
      for (const item of value.components) {
        if (!object(item)) throw new TypeError("Invalid A2UI component");
        const component = item as RawComponent;
        const componentId = id(component.id, "component id");
        if (batchIds.has(componentId)) throw new TypeError("Duplicate A2UI component id");
        batchIds.add(componentId);
        id(component.component, "component name");
        nextComponents.set(componentId, structuredClone(component));
        if (componentId === "root") {
          if (!Array.isArray(component.children)) throw new TypeError("A2UI root needs children");
          nextRootChildren = component.children.map((child) => id(typeof child === "string" ? child : child && (child as { id?: unknown }).id, "root child id"));
        }
      }
      if (!nextRootChildren.length) nextRootChildren = [...nextComponents.keys()].filter((componentId) => componentId !== "root");
      const event = envelope("surface.updated", { tree: tree(nextRootChildren, nextComponents), data: current.data }, sequence + 1, revision + 1);
      const result = runtime.apply(event);
      components.clear();
      for (const [key, component] of nextComponents) components.set(key, component);
      rootChildren = nextRootChildren;
      sequence++;
      revision++;
      return result;
    }
    if (operation === "updateDataModel") {
      if (value.surfaceId !== current.surfaceId)
        throw new Error("A2UI surface scope mismatch");
      const path = value.path;
      if (typeof path !== "string" || (path && !path.startsWith("/")) || path.includes("__proto__"))
        throw new TypeError("Invalid A2UI data path");
      if (!("value" in value) || !json(value.value)) throw new TypeError("Invalid A2UI data value");
      const event = envelope("surface.patch", {
        baseRevision: current.revision,
        target: "data",
        patch: [{ op: path ? "add" : "replace", path: path || "", value: value.value }],
      }, sequence + 1, revision + 1);
      const result = runtime.apply(event);
      sequence++;
      revision++;
      return result;
    }
    if (operation === "deleteSurface") {
      if (value.surfaceId !== current.surfaceId)
        throw new Error("A2UI surface scope mismatch");
      const event = envelope("surface.closed", { reason: "a2ui.deleteSurface" }, sequence + 1, revision + 1);
      const result = runtime.apply(event);
      active = false;
      components.clear();
      rootChildren = [];
      sequence = 0;
      revision = 0;
      runtime.reset();
      return result;
    }
    throw new TypeError("Unsupported A2UI operation " + operation);
  }
  return {
    apply,
    submitAction(name: string, input?: JsonValue) {
      const current = requireActive();
      id(name, "action name");
      if (input !== undefined && !json(input)) throw new TypeError("Invalid A2UI action input");
      const nextSequence = sequence + 1;
      const event = {
        version: 1 as const,
        id: "a2ui-action:" + String(nextSequence),
        sequence: nextSequence,
        sessionId: options.sessionId ?? "a2ui-session",
        runId: options.runId ?? null,
        surfaceId: options.surfaceId ?? "a2ui-surface",
        catalogId: catalog.id,
        revision: current.revision,
        createdAt: now(),
        type: "surface.action_submitted" as const,
        data: { actionId: "a2ui-action:" + String(nextSequence), name, ...(input === undefined ? {} : { input }) },
      };
      const result = runtime.apply(event);
      sequence = nextSequence;
      return result;
    },
    snapshot: () => runtime.snapshot(),
    subscribe: runtime.subscribe,
    dispose: runtime.dispose,
  };
}
