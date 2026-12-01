// Uses the original host's storage, routes, and React preview component alongside Vue cards.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { openJournal } from "../../examples/sqlite-host.mjs";
import { openBrowserHost } from "../browser-host.mjs";
import { loomHost } from "./loom-host.mjs";
import { mriHost } from "./mri-host.mjs";

const kind = process.argv[2];
if (!["loom", "mri"].includes(kind)) throw Error("Choose loom or mri");
const root = resolve(process.env[kind.toUpperCase() + "_REPO"]);
if (kind === "mri" && !process.env.MRI_TEST_DATABASE_URL)
  throw Error("Set MRI_TEST_DATABASE_URL to a disposable PostgreSQL database");
const dir = await mkdtemp(join(tmpdir(), kind + "-cards-")),
  db = new DatabaseSync(join(dir, "events.db")),
  journal = openJournal(db);
let upstream, host, browser;
try {
  const publish = (d) => {
    journal.publish("cards", d);
    host?.flush();
  };
  let assets = new Map();
  const queryFor = (r) =>
    new URLSearchParams({
      sessionId: "cards",
      artifactId: r.id,
      version: String(r.version),
    });
  host = await openBrowserHost({
    journal,
    sessionId: "cards",
    app: "test/host-cards/app.mjs",
    async handleRequest(u, _req, res) {
      if (assets.has(u.pathname)) {
        res.setHeader(
          "content-type",
          u.pathname.endsWith(".js") ? "text/javascript" : "text/css",
        );
        res.end(assets.get(u.pathname));
        return true;
      }
      if (["/authorize", "/preview", "/preview-record"].includes(u.pathname)) {
        const r = upstream.records.find(
          (rec) =>
            u.searchParams.get("sessionId") === "cards" &&
            u.searchParams.get("artifactId") === rec.id &&
            u.searchParams.get("version") === String(rec.version),
        );
        if (!r) {
          res.writeHead(404);
          res.end();
          return true;
        }
        if (u.pathname === "/preview") {
          res.setHeader("content-type", "text/html");
          res.end(
            '<!doctype html><meta charset="utf-8"><main></main><script src="/native.js"></script>',
          );
        } else {
          res.setHeader("content-type", "application/json");
          res.end(
            JSON.stringify(
              u.pathname === "/authorize"
                ? {}
                : kind === "loom"
                  ? { id: r.id, version: r.version }
                  : { artifact: r.item, initialFile: "calibration.svg" },
            ),
          );
        }
        return true;
      }
      if (u.pathname.startsWith("/api/")) {
        const reply = await upstream.app.inject({
          method: "GET",
          url: u.pathname + u.search,
        });
        res.writeHead(reply.statusCode, reply.headers);
        res.end(reply.rawPayload);
        return true;
      }
      return false;
    },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(host.url);
  await tab.locator('[data-connection="connected"]').waitFor();
  upstream = await (kind === "loom" ? loomHost : mriHost)(root, dir, publish);
  const source =
    'import React from "react";import {createRoot} from "react-dom/client";import ' +
    (kind === "loom" ? "Viewer" : "{ArtifactWorkspace as Viewer}") +
    ' from "./' +
    upstream.viewer +
    '";fetch("/preview-record"+location.search).then(r=>{if(!r.ok)throw Error("Unauthorized");return r.json()}).then(props=>createRoot(document.querySelector("main")).render(React.createElement(Viewer,props)));';
  const bundle = await build({
    stdin: { contents: source, resolveDir: root },
    absWorkingDir: root,
    outdir: "test-output",
    write: false,
    bundle: true,
    jsx: "automatic",
    loader: { ".woff2": "dataurl", ".woff": "dataurl", ".ttf": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  assets = new Map(
    bundle.outputFiles.map((f) => [
      "/native." + f.path.split(".").pop(),
      f.contents,
    ]),
  );
  await tab.locator('[data-kind="artifact"]').nth(1).waitFor();
  if (kind === "mri") {
    await tab.getByText(upstream.summary, { exact: true }).waitFor();
    assert.equal(
      await tab.locator('[data-kind="tool"][data-status="succeeded"]').count(),
      2,
    );
  }
  for (const [i, r] of upstream.records.entries()) {
    await tab.reload();
    const card = tab
      .locator('[data-kind="artifact"]')
      .filter({ hasText: r.title })
      .filter({ hasText: "v" + r.version });
    await card.getByRole("button", { name: "查看产物" }).click();
    const workspace = tab.frameLocator('iframe[title="Artifact workspace"]');
    if (kind === "loom") {
      await workspace
        .frameLocator('iframe[title="网页产物预览"]')
        .getByText(r.marker, { exact: true })
        .waitFor();
    } else {
      const img = workspace.locator('img[src*="calibration.svg"]');
      await img.waitFor();
      const seen = await img.evaluate(async (el) => {
        await el.decode();
        return { width: el.naturalWidth, url: el.src };
      });
      assert.equal(seen.width, r.width);
      assert.ok(new URL(seen.url).pathname.includes("/" + r.id + "/"));
      const bytes = await (await tab.request.get(seen.url)).body();
      assert.equal(createHash("sha256").update(bytes).digest("hex"), r.hash);
    }
    const invalid = queryFor(r);
    invalid.set(i === 0 ? "version" : "sessionId", "wrong");
    assert.equal(
      (await tab.request.get(host.url + "/authorize?" + invalid)).status(),
      404,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS " +
      kind +
      " native archive, original preview, version identity and browser reload",
  );
} finally {
  try {
    await browser?.close();
    await host?.close();
    await upstream?.close();
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
