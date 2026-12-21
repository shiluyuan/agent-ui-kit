import { checkClock, checkMutation, sameClock, withDeadline } from "./draft-protocol.js";
import type {
  DraftClock, DraftLocal, DraftMutation, DraftSnapshot, DraftSync,
  DraftSyncOptions, DraftSyncState, DraftSyncStatus,
} from "./draft-protocol.js";

/**
 * One controller per authorized file and identity. The host owns transport,
 * validation, local storage and the decision to publish a file version.
 * Values in this API are immutable snapshots. Null is an explicit discard.
 */
export function createDraftSync<T>(options: DraftSyncOptions<T>): DraftSync<T> {
  const {
    delayMs = 450,
    retryMs = [1_000, 3_000, 10_000],
    timeoutMs = 15_000,
    equal = Object.is,
  } = options;
  if (!timeoutMs || [timeoutMs, delayMs, ...retryMs].some(
    ms => !Number.isSafeInteger(ms) || ms < 0 || ms > 2_147_483_647,
  )) throw new RangeError("Invalid draft sync timing");
  const same = (a: T | null, b: T | null) => a === b ||
    (a !== null && b !== null && equal(a, b));

  let state: DraftSyncState<T> = { status: "idle", draft: null, dirty: false };
  let started = false, disposed = false, online = options.online ?? true;
  let base: DraftClock | undefined, remote: DraftSnapshot<T> | undefined;
  let draft: T | null = null, pending: DraftMutation<T> | undefined;
  let dirty = false, conflict = false, needsRead = true;
  let operation: AbortController | undefined;
  let task: Promise<void> | undefined;
  let retries = 0, notBefore = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const current = (): DraftSyncStatus => !online ? "offline" :
    conflict ? "conflict" : dirty ? "dirty" : "synced";
  function publish(status = current()) {
    if (disposed) return;
    state = { status, draft, dirty, remote, base, pending, synced: !!base && !dirty && !pending };
    options.onChange?.(state);
  }
  function schedule(ms: number) {
    clearTimeout(timer);
    if (started && !disposed && online) timer = setTimeout(() => void run(), ms);
  }
  function useServer(value: DraftSnapshot<T>) {
    base = checkClock(value);
    pending = undefined;
    draft = value.draft;
    dirty = conflict = false;
  }
  function reconcile(value: DraftSnapshot<T>) {
    const clock = checkClock(value);
    if (value.draft === undefined ||
        (base?.scope === value.scope && value.revision < base.revision) ||
        (remote?.scope === value.scope && value.revision < remote.revision))
      throw new TypeError("Invalid or out-of-order draft");
    remote = value;
    if (!dirty) return useServer(value);
    if (pending && !sameClock(base, value)) {
      // A single intervening write matching the pending snapshot can be
      // acknowledged. Never treat a later author's revision as our receipt.
      if (value.scope === pending.scope && value.revision === pending.expectedRevision + 1 &&
          same(value.draft, pending.draft)) base = clock;
      pending = undefined;
    }
    if (!pending && same(draft, value.draft)) return useServer(value);
    if (!base && value.revision === 0 && value.draft === null) base = clock;
    // Keep local data until the user explicitly chooses what to keep.
    if (!sameClock(base, value)) conflict = true;
  }
  async function read(request: AbortController) {
    needsRead = false;
    publish("loading");
    const value = await withDeadline(request, timeoutMs, () => options.read(request.signal));
    request.signal.throwIfAborted();
    reconcile(value);
  }
  async function write(request: AbortController) {
    const { revision: expectedRevision, scope } = base!;
    const change = pending ?? { expectedRevision, scope, draft, clientInputId: options.key() };
    checkMutation(change);
    pending = change;
    // The host can durably retain the exact request before dispatch.
    publish("saving");
    const ack = await withDeadline(request, timeoutMs, () => options.write(change, request.signal));
    request.signal.throwIfAborted();
    if (ack.scope !== change.scope || ack.revision !== change.expectedRevision + 1)
      throw new TypeError("Invalid draft receipt");
    base = checkClock(ack);
    remote = { ...base, draft: change.draft };
    pending = undefined;
    dirty = !same(draft, change.draft);
    retries = 0;
  }

  function fail(error: unknown, writing: boolean) {
    const response = error as { status?: number; retryAfterMs?: number } | undefined;
    const status = response?.status;
    needsRead = true;
    if (status && [401, 403, 404, 410].includes(status)) {
      // Only private, unsent edits can remain after authorization was lost.
      if (!dirty) { draft = null; base = undefined; }
      remote = pending = undefined;
      conflict = dirty;
      publish("denied");
      return;
    }
    if (writing && status === 409) {
      pending = undefined;
      conflict = true;
      return true;
    }
    const retryable = !status || status >= 500 || status === 408 || status === 429;
    // Validation failures are decisive. An edit must not retry the rejected bytes.
    if (writing && !retryable) pending = undefined;
    const after = response?.retryAfterMs ?? 0;
    if (retryable && Number.isSafeInteger(after) && after > 0)
      notBefore = Date.now() + after;
    publish("error");
    if (retryable) {
      const delay = retryMs[retries++];
      if (delay !== undefined && Number.isSafeInteger(after) && after <= 2_147_483_647)
        schedule(Math.max(delay, after));
    }
  }

  async function drain() {
    while (started && online && !disposed && (needsRead || (dirty && !conflict))) {
      const request = operation = new AbortController();
      const writing = !needsRead;
      try {
        if (writing) await write(request);
        else await read(request);
      } catch (error) {
        if (operation !== request || disposed) return;
        if (fail(error, writing)) continue;
        return;
      } finally {
        if (operation === request) operation = undefined;
      }
      if (request.signal.aborted) return;
    }
    if (started && online && !disposed) {
      retries = 0;
      // A final notification may synchronously submit the next edit or refresh.
      // Release the completed owner before entering host code.
      task = undefined;
      publish();
    }
  }
  // Single flight, even if a subscriber requests a refresh during a write.
  function run() {
    clearTimeout(timer);
    if (task) return task;
    const wait = notBefore - Date.now();
    if (wait > 0) {
      if (wait <= 2_147_483_647) schedule(wait);
      return Promise.resolve();
    }
    let running: Promise<void>;
    running = Promise.resolve().then(() => task === running ? drain() : undefined).finally(() => {
      if (task === running) task = undefined;
    });
    task = running;
    return running;
  }
  function checkOpen() {
    if (!started || disposed) throw new Error("Inactive draft sync");
  }

  return {
    getState: () => state,
    async start(local?: DraftLocal<T>) {
      if (started || disposed) throw new Error("Draft sync already started");
      if (local) {
        if (local.draft === undefined) throw new TypeError("Invalid draft");
        if (local.base) base = checkClock(local.base);
        if (local.pending) {
          const known = checkMutation(local.pending);
          if (base && !sameClock(base, known)) throw new TypeError("Inconsistent draft base");
          base = known;
          pending = local.pending;
        }
        draft = local.draft;
        dirty = !(local.synced === true && base && !pending);
      }
      started = true;
      publish(online ? "loading" : "offline");
      if (online) await run();
    },
    edit(next) {
      checkOpen();
      if (next === undefined) throw new TypeError("Use null to discard");
      draft = next;
      dirty = !!pending || !remote || !same(draft, remote.draft);
      if (!dirty) useServer(remote!);
      if (state.status === "denied") {
        conflict = true;
        return publish("denied");
      }
      publish(operation ? state.status : current());
      if (!operation && !conflict && dirty) schedule(delayMs);
    },
    async refresh(revision) {
      if (!started || disposed || !online) return;
      if (revision !== undefined && remote && revision <= remote.revision) return;
      needsRead = true;
      await run();
    },
    resolve(choice, reviewed) {
      checkOpen();
      if (!online || !remote || state.status !== "conflict" || !conflict) return;
      if (reviewed && !sameClock(reviewed, remote)) return;
      if (choice === "remote") useServer(remote);
      else if (choice === "local") {
        base = checkClock(remote);
        pending = undefined;
        conflict = false;
        schedule(delayMs);
      } else throw new TypeError("Invalid draft decision");
      publish();
    },
    async flush() {
      if (!online || !started || disposed || state.status === "denied") return false;
      await run();
      return !disposed && state.status === "synced";
    },
    setOnline(value) {
      if (online === value || disposed) return;
      online = value;
      if (!started) return;
      needsRead = true;
      if (value) void run();
      else {
        clearTimeout(timer);
        operation?.abort();
        operation = task = undefined;
        publish("offline");
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      operation?.abort();
      operation = task = undefined;
      remote = pending = base = undefined;
      draft = null;
      state = { status: "idle", draft: null, dirty: false };
    },
  };
}
