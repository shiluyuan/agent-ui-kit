import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import {
  httpEventSource,
  watchConversation,
  fetchEventStream,
} from "../dist/core/index.js";
const until = async (predicate) => {
  for (let n = 0; n < 200; n++) {
    if (predicate()) return;
    await sleep(10);
  }
  assert.fail("expected state was not reached");
};
const event = (sequence, text) => ({
  version: 1,
  sessionId: "room",
  runId: "r",
  sequence,
  id: String(sequence),
  createdAt: "2026-12-01T00:00:00Z",
  type: "message.delta",
  data: { messageId: "m", role: "assistant", text },
});
async function harness(
  t,
  handler,
  refresh,
  initialSnapshot = false,
  options = {},
) {
  const requests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    requests.push([url.pathname, url.searchParams.get("c")]);
    handler(url, res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  const source = httpEventSource(
    {
      initialSnapshot,
      page: (c) => url + "/page?c=" + (c ?? 0),
      snapshot: () => url + "/snapshot",
      stream: (c) => url + "/stream?c=" + c,
    },
    "same-origin",
    { onUnauthorized: refresh, ...options },
  );
  let latest;
  const states = [];
  const stop = watchConversation(
    "room",
    source,
    (s) => {
      latest = s;
      states.push(s.connection);
    },
    12,
  );
  t.after(async () => {
    stop();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  return { source, requests, states, stop, current: () => latest };
}
const json = (res, data) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(data));
};
const denied = (res, status) => {
  res.writeHead(status);
  res.end();
};
for (const status of [401, 403]) {
  test(
    "SSE " + status + " pauses and explicitly resumes the same cursor",
    async (t) => {
      let allowed = false;
      const h = await harness(t, (u, r) => {
        if (u.pathname === "/page")
          return json(r, {
            events: u.searchParams.get("c") === "0" ? [event(1, "A")] : [],
            nextCursor: "1",
          });
        if (!allowed) return denied(r, status);
        r.writeHead(200, { "content-type": "text/event-stream" });
        const payload = JSON.stringify({
          events: [event(1, "A"), event(2, "乙")],
          nextCursor: "2",
        });
        const data = Buffer.from(
          ": ping\r\nevent: message\r\ndata: " + payload + "\r\n\r\n",
        );
        const cut = data.indexOf(Buffer.from("乙")) + 1;
        r.write(data.subarray(0, cut));
        setImmediate(() => r.write(data.subarray(cut)));
      });
      await until(
        () =>
          h.current()?.connection ===
          (status === 401 ? "authentication-required" : "forbidden"),
      );
      await sleep(75);
      assert.equal(h.requests.length, 2);
      assert.equal(h.current().state.entries.size, 0, "hide history on denial");
      allowed = true;
      h.current().resume();
      await until(() => h.current()?.state.sequence === 2);
      assert.equal([...h.current().state.entries.values()][0].text, "A乙");
      assert.deepEqual(
        h.requests.filter((x) => x[0] === "/page").map((x) => x[1]),
        ["0", "1"],
      );
    },
  );
}
test("denied history stops; concurrent sessions share a refresh and failed login never spins", async (t) => {
  let refreshed = 0;
  const h = await harness(
    t,
    (_, r) => denied(r, 401),
    async () => {
      refreshed++;
      await sleep(70);
      return true;
    },
  );
  let last;
  const stop = watchConversation(
    "other",
    h.source,
    (s) => {
      last = s;
    },
    12,
  );
  t.after(stop);
  await until(
    () =>
      h.requests.length === 4 &&
      last?.connection === "authentication-required" &&
      h.current()?.connection === "authentication-required",
  );
  await sleep(100);
  assert.equal(refreshed, 1);
  assert.equal(h.requests.length, 4);
});

test("snapshot permission denial never refreshes; an old resume cannot reopen a stopped session", async (t) => {
  let calls = 0;
  const h = await harness(
    t,
    (_, r) => denied(r, 403),
    () => {
      calls++;
      return true;
    },
    true,
  );
  await until(() => h.current()?.connection === "forbidden");
  const resume = h.current().resume;
  h.stop();
  resume();
  await sleep(60);
  assert.equal(calls, 0);
  assert.deepEqual(h.requests, [["/snapshot", null]]);
});
test("a successful refresh opens the stream and encounters an expired cursor", async (t) => {
  let allowed = false,
    refreshed = 0,
    expired = false;
  const h = await harness(
    t,
    (url, r) => {
      if (!allowed) return denied(r, 401);
      if (url.pathname === "/page")
        return json(r, { events: [], nextCursor: url.searchParams.get("c") });
      if (url.pathname === "/snapshot")
        return json(r, { events: [event(1, "restored")], cursor: "9" });
      if (!expired) {
        expired = true;
        return denied(r, 410);
      }
      r.writeHead(200, { "content-type": "text/event-stream" });
      r.write(": open\n\n");
    },
    () => {
      refreshed++;
      assert.equal(h.current().state.entries.size, 0, "hide history on denial");
      allowed = true;
      return true;
    },
  );
  await until(() => h.current()?.connection === "connected");
  assert.equal(refreshed, 1);
  assert.equal([...h.current().state.entries.values()][0].text, "restored");
  assert.deepEqual(h.requests, [
    ["/page", "0"],
    ["/page", "0"],
    ["/stream", "0"],
    ["/snapshot", null],
    ["/page", "9"],
    ["/stream", "9"],
  ]);
});
test("a pending login refresh cannot revive a stopped watcher", async (t) => {
  let release;
  const h = await harness(
    t,
    (_, r) => denied(r, 401),
    () => new Promise((r) => (release = r)),
  );
  await until(() => typeof release === "function");
  h.stop();
  release(true);
  await sleep(60);
  assert.equal(h.requests.length, 1);
});
test("temporary failures back off exponentially, cap at 30s and reset on data", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(Math, "random", () => 1);
  const turns = [],
    states = [];
  const src = {
    readPage: async (c) => ({ events: [], nextCursor: c ?? "0" }),
    readSnapshot: async () => assert.fail(),
    subscribe: (_, batch, lost) => {
      turns.push({ batch, lost });
      return () => {};
    },
  };
  const stop = watchConversation(
    "room",
    src,
    (s) => states.push(s.connection),
    750,
  );
  t.after(stop);
  const next = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };
  await next();
  for (const delay of [750, 1500, 3000, 6000, 12000, 24000, 30000, 30000]) {
    const n = turns.length;
    turns.at(-1).lost(Error("temporary network failure"));
    t.mock.timers.tick(delay - 1);
    await next();
    assert.equal(turns.length, n);
    t.mock.timers.tick(1);
    await next();
    assert.equal(turns.length, n + 1);
  }
  turns.at(-1).batch({ events: [event(1, "ok")], nextCursor: "1" });
  const n = turns.length;
  turns.at(-1).lost();
  t.mock.timers.tick(750);
  await next();
  assert.equal(turns.length, n + 1);
  assert.equal(states.at(-1), "connected");
});

test("resync never exposes a partial rollback from a lagging replica", async (t) => {
  let snapshots = 0,
    stream,
    calls = 0;
  const history = [event(1, "A"), event(2, "B"), event(3, "C")];
  const visible = [];
  const stop = watchConversation(
    "room",
    {
      async readPage(cursor) {
        if (cursor === null)
          return { events: history.slice(0, 2), nextCursor: "2" };
        if (cursor === "old") {
          if (++calls === 1) throw Error("interrupted recovery");
          return { events: [], nextCursor: "filtered", hasMore: true };
        }
        if (cursor === "filtered")
          return { events: history.slice(1), nextCursor: "3" };
        return { events: [], nextCursor: cursor };
      },
      async readSnapshot() {
        snapshots++;
        return { events: history.slice(0, 1), cursor: "old" };
      },
      subscribe(_, onBatch) {
        stream = onBatch;
        return () => {};
      },
    },
    (x) => visible.push(x.state.sequence),
    1,
  );
  t.after(stop);
  await until(() => stream);
  stream({ events: [event(2, "conflicting replay")], nextCursor: "2" });
  await until(() => visible.at(-1) === 3);
  assert.equal(snapshots, 2);
  assert.ok(visible.slice(visible.indexOf(2)).every((n) => n >= 2));
});

test("silent sockets, stalled paged bodies and replayed cursors recover once", async (t) => {
  let streams = 0,
    pages = 0;
  const h = await harness(
    t,
    (url, r) => {
      if (url.pathname === "/page") {
        if (++pages === 1) {
          r.write("{");
          return;
        }
        return json(r, {
          events: pages === 2 ? [event(1, "甲")] : [],
          nextCursor: "1",
        });
      }
      r.writeHead(200, { "content-type": "text/event-stream" });
      if (++streams === 1) {
        r.write(": ping\n\n");
        return;
      }
      r.write(
        "data: " +
          JSON.stringify({
            events: [event(1, "甲"), event(2, "乙")],
            nextCursor: "2",
          }) +
          "\n\n",
      );
    },
    undefined,
    false,
    { requestTimeoutMs: 300, idleTimeoutMs: 130 },
  );
  await until(() => h.current()?.state.sequence === 2);
  h.stop();
  assert.deepEqual(
    h.requests.map((x) => x[1]),
    ["0", "0", "1", "1", "1"],
  );
  assert.equal([...h.current().state.entries.values()][0].text, "甲乙");
  assert.equal(h.states.filter((v) => v === "disconnected").length, 2);
});

test("overflow in a partial SSE frame resyncs from snapshot, not from broken bytes", async (t) => {
  let opens = 0;
  const h = await harness(
    t,
    (u, r) => {
      if (u.pathname === "/snapshot")
        return json(r, { events: [event(1, "restored")], cursor: "1" });
      if (u.pathname === "/page")
        return json(r, { events: [], nextCursor: u.searchParams.get("c") });
      r.writeHead(200, { "content-type": "text/event-stream" });
      r.write(++opens === 1 ? "data: " + "x".repeat(300) : ": ok\n\n");
    },
    undefined,
    false,
    { maxBufferSize: 256 },
  );
  await until(() => opens === 2 && h.current()?.state.sequence === 1);
  assert.equal(h.requests.filter((x) => x[0] === "/snapshot").length, 1);
});

test("503 retry-after suppresses early reconnects", async (t) => {
  let pages = 0;
  const h = await harness(t, (u, r) => {
    if (u.pathname === "/page" && ++pages === 1) {
      r.writeHead(503, { "Retry-After": "1" });
      r.end();
      return;
    }
    if (u.pathname === "/page") return json(r, { events: [], nextCursor: "0" });
    r.writeHead(200, { "content-type": "text/event-stream" });
    r.write(":ok\n\n");
  });
  await until(() => h.states.includes("disconnected"));
  await sleep(200);
  assert.equal(pages, 1);
  await until(() => h.states.includes("connected"));
  assert.equal(pages, 2);
});
test("cycling history pages force a new snapshot instead of spinning", async (t) => {
  let snapshots = 0,
    reads = 0,
    stop;
  const states = [];
  stop = watchConversation(
    "room",
    {
      async readPage(c) {
        reads++;
        return snapshots
          ? { events: [], nextCursor: "end" }
          : { events: [], hasMore: true, nextCursor: c === "a" ? "b" : "a" };
      },
      async readSnapshot() {
        snapshots++;
        return { events: [], cursor: "end" };
      },
      subscribe() {
        return () => {};
      },
    },
    (x) => states.push(x.connection),
    2,
  );
  t.after(stop);
  await until(() => states.includes("connected"));
  assert.equal(snapshots, 1);
  assert.equal(reads, 4);
});
test("handshake deadline releases stalled fetch, but a healthy response stays open", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/silent") return;
    assert.equal(req.headers.accept, "text/event-stream");
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(": ok\n\n");
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  await assert.rejects(fetchEventStream(url + "/silent", {}, 120), /timeout/);
  const parent = new AbortController();
  const response = await fetchEventStream(url, { signal: parent.signal }, 250);
  const reader = response.body.getReader();
  await reader.read();
  await sleep(320);
  assert.equal(parent.signal.aborted, false);
  parent.abort();
  await assert.rejects(reader.read(), /abort/i);
});
