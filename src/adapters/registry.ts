export type AdapterKind = "runtime" | "product" | "surface";

export interface AdapterDescriptor<T = unknown> {
  readonly id: string;
  readonly kind: AdapterKind;
  readonly version: string;
  readonly adapter: T;
}

/** Registry used by hosts to add adapters without changing Core or renderers. */
export function createAdapterRegistry() {
  const entries = new Map<string, AdapterDescriptor>();
  return {
    register<T>(descriptor: AdapterDescriptor<T>) {
      if (!/^\S.{0,127}$/.test(descriptor.id) || !/^\d+\.\d+$/.test(descriptor.version))
        throw new TypeError("Invalid adapter descriptor");
      if (entries.has(descriptor.id)) throw new TypeError("Adapter already registered");
      entries.set(descriptor.id, Object.freeze({ ...descriptor }));
      return descriptor;
    },
    get(id: string) {
      return entries.get(id);
    },
    list(kind?: AdapterKind) {
      return [...entries.values()].filter((item) => !kind || item.kind === kind);
    },
    has(id: string) {
      return entries.has(id);
    },
  };
}
