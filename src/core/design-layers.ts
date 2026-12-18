import {
  createAgentDesign,
  type DesignOverrides,
  type DesignPreset,
  type AgentDesign,
  workspaceComponents,
} from "./agent-design.js";
export const designScopes = ["product", "agent", "session", "user"] as const;
export type DesignScope = (typeof designScopes)[number];
export type DesignLayerMap = Partial<Record<DesignScope, DesignOverrides>>;
export interface DesignPolicy {
  values: DesignOverrides;
  locks: readonly string[];
}
function entries(patch: DesignOverrides) {
  const result = new Map<string, unknown>();
  for (const [k, v] of Object.entries(patch)) {
    if (["metrics", "colors", "behavior"].includes(k)) {
      for (const [name, value] of Object.entries(v))
        result.set(k + "." + name, value);
    } else result.set(k, v);
  }
  return result;
}
/** Locks are trusted policy, never supplied by an imported design. */
export function resolveDesignLayers(
  base: DesignPreset | AgentDesign,
  layers: DesignLayerMap,
  policy: DesignPolicy = { values: {}, locks: [] },
) {
  let design = createAgentDesign(base, policy.values);
  const sources: Record<string, string> = {},
    ignored: { scope: DesignScope; path: string }[] = [];
  const { version, ...defaults } = design;
  for (const path of entries({
    components: workspaceComponents,
    ...defaults,
  }).keys())
    sources[path] = "base";
  const org = entries(policy.values),
    locked = new Set(policy.locks);
  for (const path of org.keys()) sources[path] = "organization";
  for (const path of locked)
    if (!org.has(path)) throw TypeError("Lock requires an organization value");
  if (Object.keys(layers).some((k) => !designScopes.includes(k as DesignScope)))
    throw TypeError("Unknown design scope");
  for (const scope of designScopes) {
    if (!Object.hasOwn(layers, scope)) continue;
    const layer = layers[scope]!;
    createAgentDesign(design, layer);
    for (const [path, value] of entries(layer)) {
      if (locked.has(path)) {
        ignored.push({ scope, path });
        continue;
      }
      const [group, key] = path.split(".");
      design = createAgentDesign(design, {
        [group]: key ? { [key]: value } : value,
      });
      sources[path] = scope;
    }
  }
  return { design, sources, ignored };
}
export class DesignRevisionConflict extends Error {}
type Row = { revision: number; value: DesignOverrides };
export function createDesignClient(
  endpoint: string,
  transport: typeof fetch = fetch,
) {
  async function request(
    scope: DesignScope,
    revision: number | undefined,
    mutation?: { value: DesignOverrides } | { rollback: number },
    signal?: AbortSignal,
  ) {
    const path =
      endpoint + (endpoint.includes("?") ? "&" : "?") + "scope=" + scope;
    const headers = new Headers();
    if (revision !== undefined) {
      if (!Number.isSafeInteger(revision) || revision < 0)
        throw RangeError("Invalid revision");
      headers.set(
        mutation ? "if-match" : "if-none-match",
        '"' + revision + '"',
      );
    }
    if (mutation) headers.set("content-type", "application/json");
    const res = await transport(path, {
      method: mutation ? "PUT" : "GET",
      headers,
      credentials: "same-origin",
      signal,
      body: mutation ? JSON.stringify(mutation) : undefined,
    });
    if (res.status === 304 && !mutation) return undefined;
    if (res.status === 412)
      throw new DesignRevisionConflict("Reload preferences");
    if (!res.ok) throw Error("Preferences HTTP " + res.status);
    const row: Row = await res.json();
    if (!Number.isSafeInteger(row.revision) || row.revision < 0 || !row.value)
      throw TypeError("Invalid preferences");
    createAgentDesign("workbench", row.value);
    return row;
  }
  return {
    load: (scope: DesignScope, since?: number, signal?: AbortSignal) =>
      request(scope, since, undefined, signal),
    async save(
      scope: DesignScope,
      expected: number,
      value: DesignOverrides,
      signal?: AbortSignal,
    ) {
      createAgentDesign("workbench", value);
      return (await request(scope, expected, { value }, signal))!;
    },
    async rollback(
      scope: DesignScope,
      expected: number,
      rollback: number,
      signal?: AbortSignal,
    ) {
      return (await request(scope, expected, { rollback }, signal))!;
    },
    watch(
      scope: DesignScope,
      update: (row: Row) => void,
      error: (e: unknown) => void,
      interval = 5000,
    ) {
      if (!Number.isFinite(interval) || interval < 250)
        throw RangeError("Invalid refresh interval");
      const controller = new AbortController();
      let since: number | undefined, timer: ReturnType<typeof setTimeout>;
      async function poll() {
        try {
          const row = await request(scope, since, undefined, controller.signal);
          if (!controller.signal.aborted && row) {
            update(row);
            since = row.revision;
          }
        } catch (e) {
          if (!controller.signal.aborted) error(e);
        }
        if (!controller.signal.aborted) timer = setTimeout(poll, interval);
      }
      void poll();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    },
  };
}
