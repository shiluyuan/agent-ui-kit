import { SourceAccessError, SourceRetryError } from "./http-source.js";
export {
  httpEventSource,
  fetchEventStream,
  retryAfterMs,
  SourceAccessError,
  SourceRetryError,
} from "./http-source.js";
import {
  restoreCheckpoint,
  type ConversationCheckpoint,
} from "./checkpoint.js";
import { applyEvents, replayEvents } from "./reducer.js";
import {
  createConversation,
  ResyncRequired,
  type ConversationState,
} from "./types.js";

export interface Page {
  events: readonly unknown[];
  nextCursor: string;
  hasMore?: boolean;
}
export interface EventSourceAdapter {
  initialSnapshot?: boolean;
  /** Report connected only after the stream handshake (HTTP adapter). */
  waitsForOpen?: boolean;
  readPage(after: string | null, signal: AbortSignal): Promise<Page>;
  readSnapshot(
    signal: AbortSignal,
  ): Promise<
    | { events: readonly unknown[]; cursor: string }
    | { checkpoint: ConversationCheckpoint; cursor: string }
  >;
  /** Replay everything strictly after the cursor, then tail live updates. */
  subscribe(
    after: string,
    onBatch: (batch: Page) => void,
    onDisconnect: (reason?: unknown) => void,
    onOpen?: () => void,
  ): () => void;
}
export type Connection =
  | "connecting"
  | "connected"
  | "disconnected"
  | "authentication-required"
  | "forbidden";
export interface LiveState {
  state: ConversationState;
  connection: Connection;
  error?: string;
  /** Resume after the host updates access for the same account. */
  resume?: () => void;
}
export function watchConversation(
  sessionId: string,
  source: EventSourceAdapter,
  notify: (s: LiveState) => void,
  retryMs = 750,
) {
  let state = createConversation(sessionId),
    cursor: string | null = null,
    accessPaused = false,
    stopped = false,
    generation = 0;
  let unsubscribe: (() => void) | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    needsSnapshot = source.initialSnapshot ?? false;
  let failures = 0,
    attemptedRefresh = false;
  const controller = new AbortController();
  const emit = (
    connection: Connection,
    reason?: unknown,
    resume?: () => void,
  ) => {
    if (!stopped)
      notify({
        state: accessPaused ? createConversation(sessionId) : state,
        connection,
        error: reason instanceof Error ? reason.message : undefined,
        ...(resume ? { resume } : {}),
      });
  };
  const accept = (page: Page) => {
    if (typeof page.nextCursor !== "string" || !Array.isArray(page.events))
      throw new ResyncRequired("Invalid page");
    if (page.hasMore && page.nextCursor === cursor)
      throw new ResyncRequired("Stationary history cursor");
    state = applyEvents(state, page.events);
    cursor = page.nextCursor;
  };
  async function connect() {
    if (stopped) return;
    const token = ++generation;
    const active = () => !stopped && generation === token;
    let openedAt: number | undefined;
    function opened() {
      if (!active()) return;
      accessPaused = false;
      openedAt = Date.now();
      attemptedRefresh = false;
      emit("connected");
    }
    function lost(reason?: unknown) {
      if (!active()) return;
      const paused = ++generation;
      unsubscribe?.();
      unsubscribe = undefined;
      if (reason instanceof SourceAccessError) {
        accessPaused = true;
        const resume = () => {
          if (stopped || generation !== paused) return;
          attemptedRefresh = false;
          failures = 0;
          void connect();
        };
        emit(
          reason.status === 401 ? "authentication-required" : "forbidden",
          reason,
          resume,
        );
        if (
          !stopped &&
          generation === paused &&
          reason.status === 401 &&
          reason.refresh &&
          !attemptedRefresh
        ) {
          attemptedRefresh = true;
          void Promise.resolve()
            .then(reason.refresh)
            .then((ok) => {
              if (ok && !stopped && generation === paused) void connect();
            })
            .catch(() => {
              /* The host may resume after interactive login. */
            });
        }
        return;
      }
      if (reason instanceof ResyncRequired) needsSnapshot = true;
      emit("disconnected", reason);
      if (openedAt !== undefined && Date.now() - openedAt >= 30000)
        failures = 0;
      const ceiling = Math.min(30000, retryMs * 2 ** Math.min(failures++, 16));
      if (!stopped)
        timer = setTimeout(
          connect,
          Math.max(
            reason instanceof SourceRetryError ? reason.retryAfterMs : 0,
            Math.round(ceiling * (0.5 + Math.random() / 2)),
          ),
        );
    }
    emit("connecting");
    try {
      if (needsSnapshot) {
        const snap = await source.readSnapshot(controller.signal);
        if (!active()) return;
        if (
          !snap ||
          typeof snap.cursor !== "string" ||
          (!("checkpoint" in snap) && !Array.isArray(snap.events))
        )
          throw new ResyncRequired("Invalid history snapshot");
        const restored =
          "checkpoint" in snap
            ? restoreCheckpoint(sessionId, snap.checkpoint)
            : replayEvents(sessionId, snap.events);
        // A lagging replica may serve an old checkpoint. Catch up off-screen
        // before replacing the visible state, even if paging fails partway.
        let candidate = restored,
          after = snap.cursor;
        const visited = new Set([after]);
        while (candidate.sequence < state.sequence) {
          const page = await source.readPage(after, controller.signal);
          if (!active()) return;
          if (
            typeof page.nextCursor !== "string" ||
            !Array.isArray(page.events) ||
            visited.has(page.nextCursor)
          )
            throw new ResyncRequired("Stale history snapshot");
          visited.add(page.nextCursor);
          const next = applyEvents(candidate, page.events);
          if (!page.hasMore && next.sequence < state.sequence)
            throw new ResyncRequired("Stale history snapshot");
          candidate = next;
          after = page.nextCursor;
        }
        state = candidate;
        cursor = after;
        needsSnapshot = false;
      }
      let page: Page;
      const cursors = new Set([cursor]);
      do {
        page = await source.readPage(cursor, controller.signal);
        if (!active()) return;
        if (page.hasMore && cursors.has(page.nextCursor))
          throw new ResyncRequired("History cursor cycle");
        cursors.add(page.nextCursor);
        accept(page);
      } while (page.hasMore);
      if (!source.waitsForOpen) opened();
      if (!active()) return;
      const stop = source.subscribe(
        cursor!,
        (batch) => {
          if (!active()) return;
          try {
            accept(batch);
            if (batch.events.length) failures = 0;
            emit("connected");
          } catch (error) {
            needsSnapshot = true;
            lost(error);
          }
        },
        lost,
        opened,
      );
      if (active()) unsubscribe = stop;
      else stop();
    } catch (error) {
      lost(error);
    }
  }
  void connect();
  return () => {
    stopped = true;
    generation++;
    controller.abort();
    clearTimeout(timer);
    unsubscribe?.();
  };
}
