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
  ): () => void;
}
export type Connection = "connecting" | "connected" | "disconnected";
export interface LiveState {
  state: ConversationState;
  connection: Connection;
  error?: string;
}
export function watchConversation(
  sessionId: string,
  source: EventSourceAdapter,
  notify: (s: LiveState) => void,
  retryMs = 750,
) {
  let state = createConversation(sessionId),
    cursor: string | null = null,
    stopped = false,
    generation = 0;
  let unsubscribe: (() => void) | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    needsSnapshot = source.initialSnapshot ?? false;
  const controller = new AbortController();
  const emit = (connection: Connection, reason?: unknown) => {
    if (!stopped)
      notify({
        state,
        connection,
        error: reason instanceof Error ? reason.message : undefined,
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
    function lost(reason?: unknown) {
      if (!active()) return;
      generation++;
      unsubscribe?.();
      unsubscribe = undefined;
      if (reason instanceof ResyncRequired) needsSnapshot = true;
      emit("disconnected", reason);
      timer = setTimeout(connect, retryMs);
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
        state =
          "checkpoint" in snap
            ? restoreCheckpoint(sessionId, snap.checkpoint)
            : replayEvents(sessionId, snap.events);
        cursor = snap.cursor;
        needsSnapshot = false;
      }
      let page: Page;
      do {
        page = await source.readPage(cursor, controller.signal);
        if (!active()) return;
        accept(page);
      } while (page.hasMore);
      emit("connected");
      const stop = source.subscribe(
        cursor!,
        (batch) => {
          if (!active()) return;
          try {
            accept(batch);
            emit("connected");
          } catch (error) {
            needsSnapshot = true;
            lost(error);
          }
        },
        lost,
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

/** HTTP pages + cursor-aware SSE with MessageEvent.data containing one Page. */
export function httpEventSource(
  urls: {
    initialSnapshot?: boolean;
    page: (cursor: string | null) => string;
    snapshot: () => string;
    stream: (cursor: string) => string;
  },
  credentials: RequestCredentials = "same-origin",
): EventSourceAdapter {
  async function get(url: string, signal: AbortSignal) {
    const res = await fetch(url, {
      signal,
      credentials,
      headers: { Accept: "application/json" },
    });
    if (res.status === 410) throw new ResyncRequired("Cursor expired");
    if (!res.ok) throw new Error("History request failed (" + res.status + ")");
    return res.json();
  }
  return {
    initialSnapshot: urls.initialSnapshot,
    readPage: (cursor, signal) => get(urls.page(cursor), signal),
    readSnapshot: (signal) => get(urls.snapshot(), signal),
    subscribe(cursor, batch, disconnect) {
      const stream = new EventSource(urls.stream(cursor), {
        withCredentials: credentials === "include",
      });
      stream.onmessage = (event) => {
        try {
          batch(JSON.parse(event.data));
        } catch {
          disconnect(new ResyncRequired("Invalid stream frame"));
        }
      };
      stream.onerror = () => disconnect(new Error("Stream disconnected"));
      return () => stream.close();
    },
  };
}
