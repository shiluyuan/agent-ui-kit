import { createParser } from "eventsource-parser";
import type { EventSourceAdapter, Page } from "./source.js";
import { ResyncRequired } from "./types.js";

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
  options: { onUnauthorized?: () => Promise<boolean> | boolean } = {},
): EventSourceAdapter {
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
    const res = await fetch(url, {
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
    throw Error("Conversation request failed (" + res.status + ")");
  }
  return {
    initialSnapshot: urls.initialSnapshot,
    waitsForOpen: true,
    readPage: async (cursor, signal) =>
      (await get(urls.page(cursor), signal, "application/json")).json(),
    readSnapshot: async (signal) =>
      (await get(urls.snapshot(), signal, "application/json")).json(),
    subscribe(cursor, batch, disconnect, open) {
      const ctrl = new AbortController();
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
        const reader = res.body.getReader(),
          decoder = new TextDecoder();
        const parser = createParser({
          onEvent(event) {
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
            parser.feed(decoder.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock();
        }
        throw Error("Stream disconnected");
      }
      void stream().catch((err) => {
        if (!ctrl.signal.aborted) {
          ctrl.abort();
          disconnect(err);
        }
      });
      return () => ctrl.abort();
    },
  };
}
