// Single-user loopback demo, Node 24. See docs/starter.md before adapting it.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createRuntime } from "./runtime.mjs";

const page = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent Studio · 本地会话</title><link rel="stylesheet" href="/app.css">
</head><body><div id="root"></div><script defer src="/app.js"></script></body></html>`;
const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 4180);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw Error("Invalid PORT");
const assets = new Map([["/", ["text/html", page]]]);
assets.set("/?mode=side", assets.get("/"));
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("app.jsx", import.meta.url))],
  bundle: true,
  jsx: "automatic",
  minify: true,
  write: false,
  outfile: "app.js",
  platform: "browser",
  target: "es2022",
});
for (const output of bundle.outputFiles) {
  const css = output.path.endsWith(".css");
  assets.set(css ? "/app.css" : "/app.js", [
    css ? "text/css" : "text/javascript",
    output.contents,
  ]);
}

const runtime = await createRuntime();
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
  if (req.method !== "POST" || !["/run", "/reset"].includes(req.url))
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
    if (runtime.busy) return reply(409, {});
    if (req.url === "/reset") {
      runtime.reset();
      return reply(200, runtime.snapshot());
    }
    if (
      typeof body?.input !== "string" ||
      !body.input.trim() ||
      body.input.length > 4000
    )
      return reply(400, {});
    const stop = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) stop.abort();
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
      );
      send({ outcome });
    } catch {
      send({ outcome: "failed" });
    }
    res.end();
  } catch {
    if (!res.headersSent) reply(400, {});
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
  runtime.cancel();
  server.close(() => runtime.close());
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
