import { createParser } from "eventsource-parser";
import type { EventSourceAdapter, Page } from "./source.js";
import { ResyncRequired } from "./types.js";

export class SourceRetryError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
  ) {
    super("Conversation request failed (" + status + ")");
  }
}
export function retryAfterMs(value: string | null) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return Number.isNaN(ms) ? 0 : Math.min(2147483647, Math.max(0, ms));
}
/** Limit time to headers without timing out a healthy long-lived response body. */
export async function fetchEventStream(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30000,
) {
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2147483647
  )
    throw new RangeError("Invalid stream handshake timeout");
  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new Error("Stream handshake timeout")),
    timeoutMs,
  );
  const headers = new Headers(init.headers);
  headers.set("Accept", "text/event-stream");
  try {
    return await fetch(url, {
      ...init,
      method: "GET",
      headers,
      cache: "no-store",
      signal: init.signal
        ? AbortSignal.any([init.signal, ctrl.signal])
        : ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}
export class SourceAccessError extends Error {
  constructor(
    readonly status: 401 | 403,
    readonly refresh?: () => Promise<boolean>,
  ) {
    super(
      status === 401
        ? "Sign in to resume this conversation"
        : "Conversation access denied",
    );
    this.name = "SourceAccessError";
  }
}

/** Pages, checkpoints and SSE all use the same credentials and status handling. */
export function httpEventSource(
  urls: {
    initialSnapshot?: boolean;
    page: (cursor: string | null) => string;
    snapshot: () => string;
    stream: (cursor: string) => string;
  },
  credentials: RequestCredentials = "same-origin",
  options: {
    onUnauthorized?: () => Promise<boolean> | boolean;
    requestTimeoutMs?: number;
    idleTimeoutMs?: number;
    maxBufferSize?: number;
  } = {},
): EventSourceAdapter {
  const {
    requestTimeoutMs = 30000,
    idleTimeoutMs = 90000,
    maxBufferSize = 4194304,
  } = options;
  for (const n of [requestTimeoutMs, idleTimeoutMs, maxBufferSize]) {
    if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647)
      throw new RangeError("Invalid conversation transport limit");
  }
  function deadline(ctrl: AbortController, ms: number) {
    return setTimeout(
      () => ctrl.abort(new Error("Conversation transport timeout")),
      ms,
    );
  }
  async function json(url: string, signal: AbortSignal) {
    const ctrl = new AbortController(),
      timer = deadline(ctrl, requestTimeoutMs);
    try {
      const res = await get(
        url,
        AbortSignal.any([ctrl.signal, signal]),
        "application/json",
      );
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
  let refreshing: Promise<boolean> | undefined;
  let authVersion = 0;
  function refresh(version: number) {
    if (version !== authVersion) return Promise.resolve(true);
    refreshing ??= Promise.resolve()
      .then(() => options.onUnauthorized!())
      .then((ok) => {
        if (ok) authVersion++;
        return ok;
      })
      .finally(() => {
        refreshing = undefined;
      });
    return refreshing;
  }
  async function get(url: string, signal: AbortSignal, accept: string) {
    const version = authVersion;
    const res =
      accept === "text/event-stream"
        ? await fetchEventStream(url, { signal, credentials }, requestTimeoutMs)
        : await fetch(url, {
            signal,
            credentials,
            cache: "no-store",
            headers: { Accept: accept },
          });
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 401 || res.status === 403)
      throw new SourceAccessError(
        res.status,
        res.status === 401 && options.onUnauthorized
          ? () => refresh(version)
          : undefined,
      );
    if (res.status === 410) throw new ResyncRequired("Cursor expired");
    if (res.status === 429 || res.status === 503)
      throw new SourceRetryError(
        res.status,
        retryAfterMs(res.headers.get("retry-after")),
      );
    throw Error("Conversation request failed (" + res.status + ")");
  }
  return {
    initialSnapshot: urls.initialSnapshot,
    waitsForOpen: true,
    readPage: (cursor, signal) => json(urls.page(cursor), signal),
    readSnapshot: (signal) => json(urls.snapshot(), signal),
    subscribe(cursor, batch, disconnect, open) {
      const ctrl = new AbortController();
      let stopped = false,
        timer: ReturnType<typeof setTimeout> | undefined;
      const reset = () => {
        clearTimeout(timer);
        timer = deadline(ctrl, idleTimeoutMs);
      };
      async function stream() {
        const res = await get(
          urls.stream(cursor),
          ctrl.signal,
          "text/event-stream",
        );
        if (
          !res.body ||
          res.headers
            .get("content-type")
            ?.split(";")[0]
            .trim()
            .toLowerCase() !== "text/event-stream"
        ) {
          await res.body?.cancel();
          throw Error("Expected an event stream");
        }
        reset();
        const reader = res.body.getReader(),
          decoder = new TextDecoder();
        const parser = createParser({
          maxBufferSize,
          onError(error) {
            if (error.type === "max-buffer-size-exceeded")
              throw new ResyncRequired("Stream frame limit exceeded");
          },
          onEvent(event) {
            if (event.data.length > maxBufferSize)
              throw new ResyncRequired("Stream frame limit exceeded");
            if (
              ctrl.signal.aborted ||
              (event.event && event.event !== "message")
            )
              return;
            let page: Page;
            try {
              page = JSON.parse(event.data);
            } catch {
              throw new ResyncRequired("Invalid stream frame");
            }
            batch(page);
          },
        });
        try {
          open?.();
          while (!ctrl.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            reset();
            parser.feed(decoder.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock();
        }
        throw Error("Stream disconnected");
      }
      void stream().catch((err) => {
        clearTimeout(timer);
        if (stopped) return;
        const reason = ctrl.signal.aborted ? ctrl.signal.reason : err;
        ctrl.abort();
        disconnect(reason);
      });
      return () => {
        stopped = true;
        clearTimeout(timer);
        ctrl.abort();
      };
    },
  };
}
