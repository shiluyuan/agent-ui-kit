import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";

export function eventSource(sessionId) {
  if (!sessionId)
    return {
      readPage: async () => ({ events: [], nextCursor: "0" }),
      subscribe: () => () => {},
    };
  const path = (cursor) =>
    "sessionId=" + encodeURIComponent(sessionId) + "&after=" + (cursor ?? "0");
  const source = httpEventSource({
    page: (after) => "/history?" + path(after),
    stream: (after) => "/events?format=page&" + path(after),
    snapshot: () => "/history?" + path(0),
  });
  if (typeof __AGENT_INSPECT__ !== "undefined" && __AGENT_INSPECT__) {
    const { readPage, subscribe } = source;
    function inspect(page, kind) {
      for (const event of page.events) window.agentInspect(event, kind);
      return page;
    }
    source.readPage = async (...args) =>
      inspect(await readPage(...args), "history");
    source.subscribe = (after, batch, ...args) =>
      subscribe(after, (page) => batch(inspect(page, "live")), ...args);
  }
  // A history page is not a full snapshot. Rebuild across pages if the
  // stream jumps; the Kit then requests the tail and reconnects after it.
  source.readSnapshot = async (signal) => {
    const events = [];
    let cursor = "0";
    for (;;) {
      const page = await source.readPage(cursor, signal);
      events.push(...page.events);
      if (!page.hasMore) return { events, cursor: page.nextCursor };
      if (Number(page.nextCursor) <= Number(cursor))
        throw Error("历史游标未推进");
      cursor = page.nextCursor;
    }
  };
  return source;
}

export async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw Error(response.status === 409 ? "请求状态已变更" : "请求未被接受");
  return response.json();
}
