import { canonical, parseAgentEvent, type AgentEvent } from "../../core/index.js";
import {
  projectKernelEvent,
  type KernelFact,
} from "../kernel.js";

/** A bounded, ordered bridge from Agent Kernel native facts to UI events. */
export interface KernelFactMetrics {
  readonly acceptedFacts: number;
  readonly duplicateFacts: number;
  readonly projectedFacts: number;
  readonly hostOnlyFacts: number;
  readonly droppedFacts: number;
  readonly emittedEvents: number;
  readonly lastRuntimeSequence?: string;
  readonly uiSequence: number;
}

export interface KernelFactScope {
  readonly executionId?: string;
  readonly epoch?: string;
  readonly sessionId?: string;
  readonly lastRuntimeSequence?: string;
  readonly uiSequence: number;
}

export interface KernelFactMiddleware {
  /** Accept one native Kernel fact and return reducer-ready UI events. */
  accept(fact: KernelFact): readonly AgentEvent[];
  /** Clear scope, duplicate guards and metrics before a new execution. */
  reset(): void;
  scope(): KernelFactScope;
  metrics(): KernelFactMetrics;
}

export interface KernelFactMiddlewareOptions {
  /** Inject a stable source timestamp for deterministic replay tests. */
  now?: (fact: KernelFact) => string;
  /** Bound retained source identities. Kernel replay remains strictly ordered. */
  seenLimit?: number;
}

const hostOnly = new Set([
  "execution.prepared",
  "runtime.process_bound",
  "runtime.session_bound",
  "run.input_accepted",
  "run.native_ended",
  "session.state_observed",
]);

function text(value: unknown, label: string, max = 512) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new TypeError("Invalid Kernel fact " + label);
  return value;
}

function sequence(value: unknown) {
  const valueText = text(value, "runtimeSequence");
  // Kernel's schema leaves the counter unbounded. Keep the same decimal
  // semantics while bounding a hostile frame before BigInt allocation.
  if (!/^[1-9][0-9]{0,511}$/.test(valueText))
    throw new TypeError("Invalid Kernel fact runtimeSequence");
  return BigInt(valueText);
}

function hash(value: string) {
  let first = 2166136261;
  let second = 2246822519;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first ^= code;
    first = Math.imul(first, 16777619) >>> 0;
    second ^= code + index;
    second = Math.imul(second, 3266489917) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

function sourceId(fact: KernelFact, digest: string) {
  return `kernel:${hash(digest)}:${fact.runtimeSequence}`;
}

/**
 * Convert Kernel's native `runtime-event/1` facts in the host boundary.
 *
 * Kernel facts use `eventVersion`, `scope` and a string `runtimeSequence`.
 * They are intentionally different from the browser-facing UI envelope. This
 * adapter performs the normalization after scope, monotonicity and duplicate
 * checks, then validates every generated `agent-ui.events/1` frame.
 */
export function createKernelFactMiddleware(
  options: KernelFactMiddlewareOptions = {},
): KernelFactMiddleware {
  const seenLimit = options.seenLimit ?? 4096;
  if (!Number.isSafeInteger(seenLimit) || seenLimit < 64 || seenLimit > 65536)
    throw new RangeError("Invalid Kernel fact seenLimit");
  const now = options.now ?? (() => new Date().toISOString());
  let executionId: string | undefined;
  let epoch: string | undefined;
  let sessionId: string | undefined;
  let lastRuntime: bigint | undefined;
  let uiSequence = 0;
  let acceptedFacts = 0;
  let duplicateFacts = 0;
  let projectedFacts = 0;
  let hostOnlyFacts = 0;
  let droppedFacts = 0;
  let emittedEvents = 0;
  const seen = new Map<string, string>();

  function accept(fact: KernelFact): readonly AgentEvent[] {
    if (!fact || typeof fact !== "object" || fact.eventVersion !== 1)
      throw new TypeError("Invalid Kernel fact envelope");
    const factExecution = text(fact.executionId, "executionId");
    const factEpoch = text(fact.epoch, "epoch");
    const factSession = text(fact.sessionId, "sessionId");
    const runtime = sequence(fact.runtimeSequence);
    if (fact.scope !== "run" && fact.scope !== "session")
      throw new TypeError("Invalid Kernel fact scope");
    if (fact.scope === "run") {
      if (typeof fact.runId !== "string" || !fact.runId.trim())
        throw new TypeError("Invalid Kernel fact runId");
    } else if (fact.runId !== null) {
      throw new TypeError("Invalid Kernel fact session runId");
    }
    const digest = canonical(fact);
    const prior = seen.get(fact.runtimeSequence);
    if (prior !== undefined) {
      if (prior !== digest) throw new Error("Conflicting Kernel fact replay");
      duplicateFacts += 1;
      return [];
    }
    if (executionId === undefined) {
      executionId = factExecution;
      epoch = factEpoch;
      sessionId = factSession;
    } else if (
      factExecution !== executionId ||
      factEpoch !== epoch ||
      factSession !== sessionId
    ) {
      throw new Error("Kernel fact scope changed");
    }
    if (lastRuntime !== undefined && runtime <= lastRuntime)
      throw new Error("Kernel fact runtimeSequence is not increasing");
    seen.set(fact.runtimeSequence, digest);
    if (seen.size > seenLimit) seen.delete(seen.keys().next().value!);
    lastRuntime = runtime;
    acceptedFacts += 1;

    const drafts = projectKernelEvent(fact);
    if (!drafts.length) {
      if (hostOnly.has(fact.type)) hostOnlyFacts += 1;
      else droppedFacts += 1;
      return [];
    }
    projectedFacts += 1;
    const createdAt = now(fact);
    const baseId = sourceId(fact, digest);
    const events = drafts.map((draft, index) => {
      const event = parseAgentEvent({
        version: 1,
        id: index ? `${baseId}:${index}` : baseId,
        sequence: ++uiSequence,
        sessionId: fact.sessionId,
        runId: draft.runId,
        createdAt,
        type: draft.type,
        data: draft.data,
      });
      return event;
    });
    emittedEvents += events.length;
    return events;
  }

  return {
    accept,
    reset() {
      executionId = undefined;
      epoch = undefined;
      sessionId = undefined;
      lastRuntime = undefined;
      uiSequence = 0;
      acceptedFacts = 0;
      duplicateFacts = 0;
      projectedFacts = 0;
      hostOnlyFacts = 0;
      droppedFacts = 0;
      emittedEvents = 0;
      seen.clear();
    },
    scope() {
      return {
        executionId,
        epoch,
        sessionId,
        ...(lastRuntime === undefined ? {} : { lastRuntimeSequence: String(lastRuntime) }),
        uiSequence,
      };
    },
    metrics() {
      return {
        acceptedFacts,
        duplicateFacts,
        projectedFacts,
        hostOnlyFacts,
        droppedFacts,
        emittedEvents,
        ...(lastRuntime === undefined ? {} : { lastRuntimeSequence: String(lastRuntime) }),
        uiSequence,
      };
    },
  };
}
