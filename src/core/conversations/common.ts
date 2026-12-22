import { withDeadline } from "../draft-protocol.js";
import { ProtocolError } from "../types.js";

export type WorkspaceCall<I, O> = (input: Readonly<I>, signal: AbortSignal) => Promise<O>;
export interface WorkspaceScope {
  accountId: string;
  authEpoch: string;
  workspaceId: string;
}
export interface ReadOptions {
  timeoutMs?: number;
  /** Drop all state derived under a revoked authorization epoch. */
  onDenied?: () => void;
}
export function store<T extends object>(initial: T) {
  let current = Object.freeze(initial);
  const listeners = new Set<() => void>();
  let closed = false;
  function set(next: Partial<T>) {
    if (closed) return;
    current = Object.freeze({ ...current, ...next });
    for (const notify of [...listeners]) notify();
  }
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      if (!closed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set,
    replace(next: T) {
      if (closed) return;
      current = Object.freeze(next);
      for (const notify of [...listeners]) notify();
    },
    close(final = initial) {
      if (closed) return;
      closed = true;
      current = Object.freeze(final);
      const remaining = [...listeners];
      listeners.clear();
      for (const notify of remaining) notify();
    },
  };
}

export function check(ok: unknown): asserts ok {
  if (!ok) throw new ProtocolError("Invalid conversation workspace payload");
}
export const id = (s: unknown): s is string => typeof s === "string" && !!s.trim();
export const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function denied(e: unknown) {
  const status = (e as { status?: number })?.status;
  return status === 401 || status === 403;
}
export function rejection(error: unknown) {
  const { status, code } = (error ?? {}) as { status?: number; code?: string };
  return status &&
    [400, 409, 410, 413, 422].includes(status) &&
    id(code) &&
    [
      "BUSY",
      "CONFLICT",
      "STALE_LEASE",
      "INVALID_INPUT",
      "INVALID",
      "UNSUPPORTED",
      "EXPIRED",
      "TOO_LARGE",
    ].includes(code)
    ? code
    : undefined;
}
export function stale(e: unknown) {
  const err = e as { status?: number; code?: string };
  return err?.status === 409 || err?.status === 410 || err?.code === "BAD_CURSOR";
}

/** Isolate the host's wire values. Neither adapters nor callers may mutate a
 * previously reviewed input, a receipt, or a cached window. */
export function copy<T>(value: T): T {
  function lock(obj: unknown) {
    if (!obj || typeof obj !== "object" || Object.isFrozen(obj)) return;
    Object.freeze(obj);
    for (const child of Object.values(obj)) lock(child);
  }
  const result = structuredClone(value);
  lock(result);
  return result;
}

/** Independent latest-wins slots. Clearing a view also invalidates callbacks
 * from transports that ignored abort, including A -> B -> A switches. */
export function tasks(options: ReadOptions) {
  const pending = new Map<string, AbortController>();
  let closed = false;
  function stop(slot: string) {
    const job = pending.get(slot);
    pending.delete(slot);
    job?.abort();
  }
  async function run<T>(
    slot: string,
    call: (signal: AbortSignal) => Promise<T>,
    accept: (value: T) => void,
    fail: (error: unknown) => void,
  ): Promise<boolean> {
    if (closed) return false;
    stop(slot);
    const job = new AbortController();
    pending.set(slot, job);
    try {
      const result = await withDeadline(job, options.timeoutMs ?? 30_000, () => call(job.signal));
      if (pending.get(slot) !== job) return false;
      accept(result);
      return true;
    } catch (error) {
      if (pending.get(slot) !== job) return false;
      if (denied(error) && options.onDenied) options.onDenied();
      else fail(error);
      return false;
    } finally {
      if (pending.get(slot) === job) pending.delete(slot);
    }
  }
  return {
    run,
    stop,
    busy: (slot: string) => pending.has(slot),
    dispose() {
      closed = true;
      for (const slot of pending.keys()) stop(slot);
    },
  };
}
