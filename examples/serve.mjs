import { build } from "esbuild";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createKernelFactMiddleware } from "../dist/adapters/kernel.js";
import { buildLegacyDemos, serveLegacyApi } from "./hub/legacy.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));

function kernelBridgeFixture() {
  const facts = readFileSync(new URL("../docs/examples/kernel-facts.jsonl", import.meta.url), "utf8")
    .trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const middleware = createKernelFactMiddleware({
    now: (fact) => new Date(Date.parse("2027-01-01T00:00:00.000Z") + Number(fact.runtimeSequence) * 1000).toISOString(),
  });
  const ledger = [];
  const events = [];
  for (const fact of facts) {
    const projected = middleware.accept(fact);
    events.push(...projected);
    ledger.push({
      runtimeSequence: fact.runtimeSequence,
      type: fact.type,
      lane: projected.length ? "ui" : ["execution.prepared", "runtime.process_bound", "runtime.session_bound", "run.input_accepted", "run.native_ended", "session.state_observed"].includes(fact.type) ? "host-only" : "dropped",
      projected: projected.map((event) => event.type),
      raw: fact,
    });
  }
  return { facts, events, ledger, metrics: middleware.metrics(), scope: middleware.scope() };
}

const kernelBridge = kernelBridgeFixture();
export async function start(port = 0) {
  const { outputFiles } = await build({
    absWorkingDir: root,
    // The default demo is one product hub. The older standalone examples
    // remain available through their own scripts, while this entry point
    // keeps every product surface in one navigable page.
    entryPoints: ["examples/hub/app.jsx"],
    outdir: "demo",
    bundle: true,
    write: false,
    loader: { ".jsonl": "text" },
    define: { "process.env.NODE_ENV": '"production"' },
    entryNames: "hub",
  });
  const assets = new Map(
    outputFiles.map((f) => ["/" + f.path.split("/").pop(), f.contents]),
  );
  const legacyAssets = await buildLegacyDemos();
  const html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#101827"><title>Agent UI Kit · Product Demo Hub</title><link rel="stylesheet" href="/hub.css"></head><body><div id="app"></div><script src="/hub.js"></script></body></html>';
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;
    if (pathname === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      // The demo is a local development surface. Do not let a previous Hub
      // bundle survive a refresh while the source is being iterated on.
      res.setHeader("Cache-Control", "no-store");
      res.end(html);
    } else if (legacyAssets.has(pathname)) {
      const asset = legacyAssets.get(pathname);
      res.setHeader("Content-Type", asset.type + "; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(asset.body);
    } else if (pathname.startsWith("/legacy/")) {
      Promise.resolve(serveLegacyApi(req, res, pathname, url)).then((handled) => {
        if (!handled && !res.writableEnded) res.writeHead(404).end();
      }).catch(() => {
        if (!res.writableEnded) res.writeHead(500).end();
      });
    } else if (pathname === "/api/demo/kernel/meta") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({
        contract: "agent-kernel runtime-event/1",
        mapping: "runtime-to-ui/1",
        delivery: "agent-ui.events/1",
        harnessId: "codex",
        transportId: "kernel-host-stdio",
        runtimeCursor: kernelBridge.scope.lastRuntimeSequence ?? "0",
        uiCursor: String(kernelBridge.events.at(-1)?.sequence ?? 0),
        ...kernelBridge.metrics,
        ledger: kernelBridge.ledger,
      }));
    } else if (pathname === "/api/demo/kernel/snapshot") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ events: [], cursor: "0" }));
    } else if (pathname === "/api/demo/kernel/page") {
      const after = Number(new URL(req.url ?? pathname, "http://127.0.0.1").searchParams.get("after") ?? 0);
      const events = kernelBridge.events.filter((event) => event.sequence > after);
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ events, nextCursor: String(kernelBridge.events.at(-1)?.sequence ?? after), hasMore: false }));
    } else if (pathname === "/api/demo/kernel/stream") {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(`event: message\ndata: ${JSON.stringify({ events: [], nextCursor: String(kernelBridge.events.at(-1)?.sequence ?? 0), hasMore: false })}\n\n`);
      const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15000);
      req.on("close", () => clearInterval(keepAlive));
    } else if (assets.has(pathname)) {
      res.setHeader(
        "Content-Type",
        pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
      );
      res.setHeader("Cache-Control", "no-store");
      res.end(assets.get(pathname));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((yes, no) => {
    server.once("error", no);
    server.listen(port, "127.0.0.1", yes);
  });
  return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await start(Number(process.env.PORT ?? 4173));
  console.log("http://127.0.0.1:" + server.address().port);
}
