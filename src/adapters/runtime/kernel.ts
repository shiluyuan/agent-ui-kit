export * from "../kernel.js";
import {
  assertRuntimeEvent,
  projectRuntimeEvent,
  type RuntimeEvent,
  type RuntimeProjection,
} from "../../core/runtime-to-ui.js";
import { canonical } from "../../core/validation.js";

export interface KernelRuntimeAdapter {
  project(event: unknown): RuntimeProjection | undefined;
  reset(): void;
  scope(): { executionId?: string; epoch?: string; sessionId?: string; lastSequence: number };
}

/**
 * Stateful adapter for the browser-facing RuntimeEventEnvelope.
 *
 * Native Agent Kernel `runtime.event` facts use `eventVersion` and the string
 * `runtimeSequence`. Normalize those at the Host boundary with
 * `createKernelFactMiddleware` before calling this adapter or Core reducers.
 */
export function createKernelRuntimeAdapter(): KernelRuntimeAdapter {
  let executionId: string | undefined;
  let epoch: string | undefined;
  let sessionId: string | undefined;
  let lastSequence = 0;
  const seen = new Map<string, string>();
  return {
    project(input: unknown) {
      assertRuntimeEvent(input);
      const event = input as RuntimeEvent;
      const digest = canonical(event);
      const previous = seen.get(event.id);
      if (previous) {
        if (previous !== digest) throw new Error("Kernel runtime event ID was reused");
        return undefined;
      }
      if (executionId === undefined) {
        executionId = event.executionId;
        epoch = event.epoch;
        sessionId = event.sessionId;
      }
      if (event.executionId !== executionId || event.epoch !== epoch || event.sessionId !== sessionId)
        throw new Error("Kernel runtime scope changed");
      if (event.sequence <= lastSequence)
        throw new Error("Kernel runtime sequence is not increasing");
      seen.set(event.id, digest);
      if (seen.size > 4096) seen.delete(seen.keys().next().value!);
      lastSequence = event.sequence;
      return projectRuntimeEvent(event);
    },
    reset() {
      executionId = undefined;
      epoch = undefined;
      sessionId = undefined;
      lastSequence = 0;
      seen.clear();
    },
    scope() {
      return { executionId, epoch, sessionId, lastSequence };
    },
  };
}

// Native Kernel facts use eventVersion/scope/runtimeSequence. Keep the
// stateful native bridge beside the normalized RuntimeEvent adapter so hosts
// can choose the correct boundary explicitly.
export { createKernelFactMiddleware } from "./kernel-fact.js";
export type {
  KernelFactMiddleware,
  KernelFactMiddlewareOptions,
  KernelFactMetrics,
  KernelFactScope,
} from "./kernel-fact.js";
