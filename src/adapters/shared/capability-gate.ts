export interface CapabilityGateOptions {
  readonly allowed?: readonly string[];
  readonly denied?: readonly string[];
}

/** Display gating is separate from Host authorization. It never grants a capability. */
export function createCapabilityGate(options: CapabilityGateOptions = {}) {
  const allowed = options.allowed && new Set(options.allowed);
  const denied = new Set(options.denied ?? []);
  return {
    visible(capability: string) {
      if (typeof capability !== "string" || !capability.trim()) return false;
      return !denied.has(capability) && (!allowed || allowed.has(capability));
    },
    list(capabilities: readonly string[]) {
      return capabilities.filter((capability) => !denied.has(capability) && (!allowed || allowed.has(capability)));
    },
  };
}
