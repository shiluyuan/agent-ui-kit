// Single-user loopback demo, Node 24. See docs/starter.md before adapting it.
import { createServer } from "node:http";
import { studio } from "../studio.mjs";
import { createRuntime } from "./runtime.mjs";

const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 4180);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw Error("Invalid PORT");
const { assets } = await studio(import.meta.dirname, "chat");

const runtime = await createRuntime();
let current;
const server = createServer(async (req, res) => {
  const authority = host + ":" + server.address().port;
  const reply = (status, data) =>
    res
      .writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
  );
  if (
    req.headers.host !== authority ||
    (req.headers.origin && req.headers.origin !== "http://" + authority) ||
    req.headers["sec-fetch-site"] === "cross-site"
  )
    return reply(403, {});
  if (req.method === "GET" && assets.has(req.url)) {
    const [type, data] = assets.get(req.url);
    return res
      .writeHead(200, { "Content-Type": type + "; charset=utf-8" })
      .end(data);
  }
  if (req.method === "GET" && req.url === "/state")
    return reply(200, runtime.snapshot());
  if (
    req.method !== "POST" ||
    !["/run", "/reset", "/change", "/stop"].includes(req.url)
  )
    return reply(404, {});
  if (
    req.headers.origin !== "http://" + authority ||
    req.headers["content-type"] !== "application/json"
  )
    return reply(403, {});
  try {
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      if (raw.length > 16384) return reply(413, {});
    }
    const body = JSON.parse(raw);
    if (req.url === "/stop") {
      if (!runtime.durable || !current || current.request !== body?.request)
        return reply(409, {});
      current.stop.abort();
      return reply(200, {});
    }
    if (runtime.busy) return reply(409, {});
    if (req.url === "/reset" || req.url === "/change") {
      if (!runtime.durable && req.url === "/change") return reply(404, {});
      runtime.change(
        body,
        req.url === "/reset" ? { type: "new" } : body.action,
      );
      return reply(200, runtime.snapshot());
    }
    if (
      typeof body?.input !== "string" ||
      !body.input.trim() ||
      body.input.length > 4000
    )
      return reply(400, {});
    const stop = new AbortController();
    const runId = runtime.admit(body);
    current = { stop, request: body.request };
    res.once("close", () => {
      if (!runtime.durable && !res.writableEnded) stop.abort();
    });
    res.writeHead(200, {
      "Content-Type": "application/x-ndjson; charset=utf-8",
    });
    const send = (record) => {
      if (!res.destroyed) res.write(JSON.stringify(record) + "\n");
    };
    try {
      const outcome = await runtime.run(
        body.input.trim(),
        (event) => send({ event }),
        stop.signal,
        runId,
      );
      send({ outcome });
    } catch {
      send({ outcome: "failed" });
    }
    current = undefined;
    res.end();
  } catch (error) {
    if (!res.headersSent && error.code === "COOLDOWN") return reply(429, {});
    if (!res.headersSent)
      reply(["STALE", "CONFLICT", "BUSY"].includes(error.code) ? 409 : 400, {});
    else res.end();
  }
});
server.once("error", async (error) => {
  await runtime.close();
  console.error("Local server could not start:", error.code);
  process.exitCode = 1;
});
server.listen(port, host, () =>
  console.log(
    "Agent Studio http://" +
      host +
      ":" +
      server.address().port +
      "  ·  文档侧栏 http://" +
      host +
      ":" +
      server.address().port +
      "/?mode=side",
  ),
);
function shutdown() {
  current?.stop.abort();
  runtime.cancel();
  server.close(async () => {
    while (runtime.busy)
      await new Promise((resolve) => setTimeout(resolve, 25));
    await runtime.close();
  });
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
