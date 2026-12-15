/** One presentation update per key. A final may arrive before the first paint. */
export type LiveUpdate<Snapshot, Final = Snapshot> =
  | { readonly type: "snapshot"; readonly value: Snapshot }
  | {
      readonly type: "complete";
      readonly value: Final;
      readonly snapshot?: Snapshot;
    }
  | { readonly type: "cancel" };

export interface LiveBufferOptions<Snapshot> {
  /** Return a function that releases the scheduled callback. */
  schedule?: (flush: () => void) => () => void;
  /** Pure, within-batch merge. Defaults to replacing the previous snapshot. */
  merge?: (previous: Snapshot, incoming: Snapshot) => Snapshot;
  /** Publish immediately on reaching this many distinct pending keys. */
  maxPending?: number;
  /** Number of recently completed/cancelled keys protected against late writes. */
  maxClosed?: number;
}

function schedulePaint(flush: () => void) {
  const canPaint =
    typeof requestAnimationFrame === "function" &&
    typeof cancelAnimationFrame === "function" &&
    (typeof document === "undefined" || !document.hidden);
  const frame = canPaint ? requestAnimationFrame(flush) : undefined;
  // A visible tab can be hidden between scheduling and its next frame.
  const timer = setTimeout(flush, canPaint ? 100 : 16);
  return () => {
    clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
  };
}

/**
 * Coalesce cumulative UI snapshots after source ordering and validation.
 * Keep one buffer per subscription. Durable events and cursors stay upstream.
 */
export function createLiveBuffer<Snapshot, Final = Snapshot>(
  publish: (batch: ReadonlyMap<string, LiveUpdate<Snapshot, Final>>) => void,
  {
    schedule = schedulePaint,
    merge = (_, next) => next,
    maxPending = 256,
    maxClosed = 1024,
  }: LiveBufferOptions<Snapshot> = {},
) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1)
    throw new RangeError("maxPending must be a positive integer");
  if (!Number.isSafeInteger(maxClosed) || maxClosed < 1)
    throw new RangeError("maxClosed must be a positive integer");

  type Update = LiveUpdate<Snapshot, Final>;
  let pending = new Map<string, Update>();
  const closed = new Set<string>();
  let unschedule: (() => void) | undefined;
  let disposed = false;

  function detach() {
    const batch = pending;
    const stop = unschedule;
    // Detach before invoking host code. A stale callback must never flush a
    // newer batch, even after a reset or a reentrant publish.
    pending = new Map();
    unschedule = undefined;
    stop?.();
    return batch;
  }

  function flush() {
    if (pending.size) publish(detach());
  }

  function snapshot(key: string, value: Snapshot) {
    if (disposed || closed.has(key)) return false;
    const previous = pending.get(key);
    if (previous?.type === "snapshot") value = merge(previous.value, value);
    pending.set(key, { type: "snapshot", value });
    if (pending.size >= maxPending) flush();
    else if (!unschedule) {
      const batch = pending;
      const stop = schedule(() => {
        if (pending === batch) flush();
      });
      if (pending === batch) unschedule = stop;
      else stop(); // The scheduler fired synchronously.
    }
    return true;
  }

  function close(key: string, update: Update) {
    if (disposed || closed.has(key)) return false;
    if (closed.size >= maxClosed) closed.delete(closed.values().next().value!);
    closed.add(key);
    pending.set(key, update);
    flush();
    return true;
  }

  function complete(key: string, value: Final) {
    const previous = pending.get(key);
    return close(key, {
      type: "complete",
      value,
      ...(previous?.type === "snapshot" ? { snapshot: previous.value } : {}),
    });
  }

  function cancel(key: string) {
    return close(key, { type: "cancel" });
  }

  /** Drop pending work and terminal guards when replacing the stream. */
  function discard() {
    closed.clear();
    detach();
  }

  /** Permanently reject further writes, including from a stale subscription. */
  function dispose() {
    disposed = true;
    discard();
  }

  return { snapshot, complete, cancel, flush, discard, dispose };
}
