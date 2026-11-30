// Optional two-repository integration. Runs a Rust worker and a real Chromium browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
const kit = fileURLToPath(new URL("../", import.meta.url)),
  kernel = resolve(process.env.KERNEL_REPO ?? join(kit, "../agent-kernel"));
const { createKernelClient } = await import(
  pathToFileURL(join(kernel, "bindings/node/index.mjs"))
);
const tmp = await mkdtemp(join(tmpdir(), "kernel-ui-")),
  live = process.env.KERNEL_E2E_CONFIG;
const db = new DatabaseSync(join(tmp, "host.db")),
  streams = new Set();
let worker, browser, server;
try {
  db.exec(
    "CREATE TABLE facts (seq TEXT PRIMARY KEY, frame TEXT NOT NULL); CREATE TABLE ui (seq INTEGER PRIMARY KEY, frame TEXT NOT NULL)",
  );
  const put = (draft) => {
    const i = db.prepare("select coalesce(max(seq),0)+1 as n from ui").get().n;
    db.prepare("insert into ui values(?,?)").run(
      i,
      JSON.stringify({
        ...draft,
        id: "e-" + i,
        sequence: i,
        sessionId: "integration",
        version: 1,
        createdAt: new Date().toISOString(),
      }),
    );
  };
  const page = (after) => {
    const events = db
      .prepare("select frame from ui where seq>? order by seq")
      .all(Number(after))
      .map((row) => JSON.parse(row.frame));
    return { events, nextCursor: String(events.at(-1)?.sequence ?? after) };
  };
  put({ runId: "r", type: "run.started", data: {} });
  function commitEvent(e) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const prev = db
        .prepare("select frame from facts where seq=?")
        .get(e.runtimeSequence);
      if (prev) assert.ok(isDeepStrictEqual(JSON.parse(prev.frame), e));
      else {
        db.prepare("insert into facts values(?,?)").run(
          e.runtimeSequence,
          JSON.stringify(e),
        );
        for (const draft of projectKernelEvent(e)) put(draft);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    for (const stream of streams) stream.flush();
  }
  const cfg = live ? resolve(live) : join(tmp, "config.json");
  if (!live)
    await writeFile(
      cfg,
      JSON.stringify({
        workspaces: { project: tmp },
        policies: {
          default: {
            backends: ["acp-v1"],
            workspaces: ["project"],
            capabilities: ["approval", "stream"],
          },
        },
        backends: {
          "acp-v1": {
            command: process.execPath,
            args: [join(kernel, "test/fixtures/acp-peer.mjs")],
          },
        },
        timeoutSeconds: 30,
      }),
    );
  worker = await createKernelClient({
    binary: resolve(
      process.env.KERNEL_BIN ?? join(kernel, "target/debug/agent-kernel"),
    ),
    config: cfg,
    commitEvent,
  });
  const buildResult = await build({
    absWorkingDir: kit,
    entryPoints: ["test/interop-app.jsx"],
    outdir: "test-dist",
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
  server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost"),
        after = url.searchParams.get("after") ?? "0";
      if (!/^\d+$/.test(after)) {
        res.writeHead(400);
        return res.end();
      }
      if (url.pathname === "/") {
        res.setHeader("Content-Type", "text/html");
        return res.end(
          '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/interop-app.css"><main></main><script src="/interop-app.js"></script>',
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
          flush() {
            const b = page(cursor);
            if (b.events.length) {
              res.write("data: " + JSON.stringify(b) + "\n\n");
              cursor = b.nextCursor;
            }
          },
        };
        streams.add(stream);
        stream.flush();
        res.on("close", () => streams.delete(stream));
        return;
      }
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/page") return res.end(JSON.stringify(page(after)));
      if (url.pathname === "/snapshot") {
        const p = page("0");
        return res.end(
          JSON.stringify({ events: p.events, cursor: p.nextCursor }),
        );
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
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto("http://127.0.0.1:" + server.address().port);
  await worker.start({
    executionId: "one",
    epoch: "first",
    sessionId: "integration",
    runId: "r",
    backend: live ? "codex" : "acp-v1",
    input: live
      ? "Compute 19+23 and return only the number. Use no tools."
      : "permissions",
    requiredCapabilities: live ? [] : ["approval"],
    workspaceRef: "project",
    policyRef: "default",
    model: live ? process.env.KERNEL_MODEL : undefined,
  });
  if (!live) {
    const a = tab
        .locator('[data-kind="approval"]')
        .filter({ has: tab.locator("strong", { hasText: /^a$/ }) }),
      b = tab
        .locator('[data-kind="approval"]')
        .filter({ has: tab.locator("strong", { hasText: /^b$/ }) });
    await b.getByRole("button", { name: "Deny" }).click();
    await a.getByRole("button", { name: "Allow" }).click();
  }
  const end = await worker.completion;
  assert.equal(end.data.outcome, "succeeded", String(end.data.reason));
  const answer = live ? "42" : "a=yes,b=no";
  await tab.getByText(answer, { exact: true }).waitFor();
  await tab.reload();
  await tab.getByText(answer, { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Passed " +
      (live ? "live Codex" : "ACP permissions") +
      " → Rust → SQLite → SSE → React → browser reload",
  );
} finally {
  await browser?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  await worker?.close();
  db.close();
  await rm(tmp, { recursive: true, force: true });
}
