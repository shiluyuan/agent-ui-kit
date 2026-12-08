// Local-only HTTP host for cross-repository browser acceptance.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
const kit = fileURLToPath(new URL("../", import.meta.url));
export async function openBrowserHost({
  journal,
  sessionId,
  workers,
  app,
  handleRequest,
}) {
  const streams = new Set();
  const buildResult = await build({
    absWorkingDir: kit,
    entryPoints: [app],
    outdir: "test-dist",
    entryNames: "client",
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const assets = new Map(
    buildResult.outputFiles.map((f) => [
      "/" + f.path.split("/").pop(),
      f.contents,
    ]),
  );
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost"),
        after = url.searchParams.get("after") ?? "0";
      if (!/^\d+$/.test(after)) {
        res.writeHead(400);
        return res.end();
      }
      if (handleRequest && (await handleRequest(url, req, res))) return;
      if (url.pathname === "/") {
        res.setHeader("Content-Type", "text/html");
        return res.end(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/client.css"><main></main><script src="/client.js"></script>',
        );
      }
      if (assets.has(url.pathname)) {
        res.setHeader(
          "Content-Type",
          url.pathname.endsWith(".css") ? "text/css" : "text/javascript",
        );
        return res.end(assets.get(url.pathname));
      }
      if (url.pathname === "/stream") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "cache-control": "no-cache",
        });
        res.write(": open\n\n");
        let cursor = after;
        const stream = {
          disconnect: () => res.destroy(),
          flush() {
            let b;
            do {
              b = journal.readPage(sessionId, cursor);
              if (b.events.length) {
                res.write("data: " + JSON.stringify(b) + "\n\n");
                cursor = b.nextCursor;
              }
            } while (b.hasMore);
          },
        };
        streams.add(stream);
        stream.flush();
        res.on("close", () => streams.delete(stream));
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/page")
        return res.end(JSON.stringify(journal.readPage(sessionId, after)));
      if (url.pathname === "/snapshot") {
        return res.end(JSON.stringify(journal.snapshot(sessionId)));
      }
      if (
        url.pathname === "/decision" &&
        req.method === "POST" &&
        req.headers.origin === "http://" + req.headers.host
      ) {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) throw Error("oversized");
        }
        const p = JSON.parse(body);
        const worker = workers.get(p.runId);
        if (p.sessionId !== sessionId || !worker) {
          res.writeHead(404);
          return res.end();
        }
        await worker.resolveApproval(
          p.requestId,
          p.optionId,
          p.clientRequestId,
        );
        return res.end("{}");
      }
      res.writeHead(404);
      res.end();
    } catch {
      res.writeHead(400);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  return {
    url: "http://127.0.0.1:" + server.address().port,
    flush() {
      for (const stream of streams) stream.flush();
    },
    disconnectStreams() {
      for (const stream of streams) stream.disconnect();
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
