/** Scoped optimistic concurrency token. A tombstone keeps its revision. */
export interface DraftClock {
  readonly revision: number;
  readonly scope: string;
}
export interface DraftSnapshot<T> extends DraftClock {
  readonly draft: T | null;
}
export interface DraftMutation<T> {
  readonly expectedRevision: number;
  readonly scope: string;
  readonly clientInputId: string;
  readonly draft: T | null;
}
/** A recoverable, immutable local snapshot, including any uncertain write. */
export interface DraftLocal<T> {
  /** True for a clean mirror. Only trusted with a known clock and no pending write. */
  readonly synced?: boolean;
  readonly draft: T | null;
  readonly base?: DraftClock;
  readonly pending?: DraftMutation<T>;
}
export type DraftSyncStatus = "idle" | "loading" | "synced" | "dirty" |
  "saving" | "offline" | "conflict" | "denied" | "error";
export interface DraftSyncState<T> extends DraftLocal<T> {
  readonly status: DraftSyncStatus;
  readonly dirty: boolean;
  readonly remote?: DraftSnapshot<T>;
}
export interface DraftSyncOptions<T> {
  read(signal: AbortSignal): Promise<DraftSnapshot<T>>;
  write(request: DraftMutation<T>, signal: AbortSignal): Promise<DraftClock>;
  /** Generate one fresh idempotency key per mutation. */
  key(): string;
  /** Compare non-null immutable drafts, including their file versions. */
  equal?(a: T, b: T): boolean;
  onChange?(state: DraftSyncState<T>): void;
  online?: boolean;
  delayMs?: number;
  timeoutMs?: number;
  /** Backoff for transient failures. Pass [] to disable automatic retries. */
  retryMs?: readonly number[];
}
export interface DraftSync<T> {
  getState(): DraftSyncState<T>;
  start(local?: DraftLocal<T>): Promise<void>;
  edit(draft: T | null): void;
  refresh(revision?: number): Promise<void>;
  resolve(choice: "local" | "remote", reviewed?: DraftClock): void;
  flush(): Promise<boolean>;
  setOnline(online: boolean): void;
  dispose(): void;
}

export function checkClock(clock: DraftClock) {
  if (!clock || !Number.isSafeInteger(clock.revision) || clock.revision < 0 ||
    typeof clock.scope !== "string" || !clock.scope.trim())
    throw new TypeError("Invalid draft clock");
  return { scope: clock.scope, revision: clock.revision };
}
export function sameClock(a: DraftClock | undefined, b: DraftClock) {
  return a?.scope === b.scope && a.revision === b.revision;
}
export function checkMutation<T>(request: DraftMutation<T>) {
  if (!request || typeof request.clientInputId !== "string" ||
      !request.clientInputId.trim() || request.draft === undefined)
    throw new TypeError("Invalid draft request");
  return checkClock({ scope: request.scope, revision: request.expectedRevision });
}

// Also bound hosts that ignore AbortSignal. Only the controller may apply the result.
export async function withDeadline<T>(request: AbortController, ms: number, run: () => Promise<T>) {
  const { signal } = request;
  signal.throwIfAborted();
  const timeout = setTimeout(() => request.abort(), ms);
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([cancelled, run()]);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
