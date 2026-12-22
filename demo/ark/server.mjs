import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createBackend, model } from "./backend/index.mjs";
process.umask(0o077);
const backend = await createBackend();
delete process.env.OPENCODE_API_KEY;
const files = { "/": "index.html", "/app.js": "app.js", "/app.css": "app.css" };
const server = createServer(async (req, res) => {
  const authority = "127.0.0.1:" + server.address().port;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
  );
  if (
    req.headers.host !== authority ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    ((req.method === "POST" || req.headers.origin) &&
      req.headers.origin !== "http://" + authority)
  )
    return res.writeHead(403).end();
  if (req.method === "GET" && Object.hasOwn(files, req.url)) {
    try {
      const bytes = await readFile(new URL("./build/" + files[req.url], import.meta.url));
      return res
        .writeHead(200, {
          "Content-Type":
            { "/": "text/html", "/app.js": "text/javascript", "/app.css": "text/css" }[req.url] +
            "; charset=utf-8",
        })
        .end(bytes);
    } catch {
      return res.writeHead(503).end("Run node build.mjs first.");
    }
  }
  if (req.url === "/configured" && req.method === "GET")
    return res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ model, configured: backend.isConfigured }));
  if (req.url.startsWith("/workspace/") && req.method === "POST") return backend.api(req, res);
  res.writeHead(404).end();
});
async function stop() {
  server.close();
  server.closeAllConnections();
  await backend.close();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
server.on("error", async (e) => {
  console.error(e.code);
  process.exitCode = 1;
  await stop();
});
server.listen(Number(process.env.PORT ?? 4196), "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + server.address().port),
);
