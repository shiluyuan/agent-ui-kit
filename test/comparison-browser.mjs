import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import {
  artifactComparisonCard,
  createCardCatalog,
} from "@shiluyuan/agent-ui-kit/core";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";
import { loomHost } from "./host-cards/loom-host.mjs";
import { selectWithKernel } from "./comparison-model.mjs";
const dir = await mkdtemp(join(tmpdir(), "comparison-")),
  db = new DatabaseSync(join(dir, "journal.db")),
  journal = openJournal(db);
let loom, host, browser;
const opened = [];
try {
  if (process.env.LOOM_REPO)
    loom = await loomHost(process.env.LOOM_REPO, dir, () => {});
  const records =
    loom?.records ??
    [1, 2].map((version) => ({
      id: "report",
      version,
      title: "review.html",
      marker: "heading-" + version,
    }));
  const [a, b] = records;
  const catalog = createCardCatalog([
    artifactComparisonCard({
      artifactId: a.id,
      title: a.title,
      versions: records.map((r) => r.version),
    }),
  ]);
  host = await openBrowserHost({
    sessionId: "loom",
    journal,
    app: "test/comparison-app.jsx",
    async handleRequest(u, req, res) {
      if (u.pathname !== "/preview") return false;
      const record = records.find(
        (r) =>
          u.searchParams.get("sessionId") === "loom" &&
          u.searchParams.get("artifactId") === r.id &&
          u.searchParams.get("version") === String(r.version),
      );
      if (!record) {
        res.writeHead(404);
        res.end();
        return true;
      }
      let content = record.marker;
      if (loom) {
        const reply = await loom.app.inject({
          method: "GET",
          url:
            "/api/v1/artifacts/" +
            encodeURIComponent(record.id) +
            "/content?version=" +
            record.version +
            "&mode=preview",
        });
        assert.equal(reply.statusCode, 200);
        content = reply.body;
      }
      opened.push(record.version);
      res.end(content);
      return true;
    },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  const pages = await Promise.all(
    ["react", "vue", "fallback"].map(async (view) => {
      const page = await browser.newPage({
        viewport: { width: view === "vue" ? 360 : 1024, height: 720 },
      });
      await page.goto(host.url + "?view=" + view);
      return page;
    }),
  );
  const publish = (d) => {
    journal.publish("loom", d);
    host.flush();
  };
  const ctx = {
    runId: null,
    entityId: "versions",
    revision: 1,
    phase: "draft",
  };
  publish(
    catalog.project("compare_artifact_versions", { from: a.version }, ctx),
  );
  for (const p of pages.slice(0, 2)) {
    await p.locator('article[data-phase="draft"]').waitFor();
    assert.equal(await p.locator("article button").count(), 0);
    await p.reload();
    await p.locator('article[data-phase="draft"]').waitFor();
  }
  // The sidebar misses the final event and must recover it from the journal.
  await pages[1].goto("about:blank");
  await pages[1].context().setOffline(true);
  const changes = [a.marker + " → " + b.marker];
  if (process.env.KERNEL_E2E_CONFIG)
    await selectWithKernel(dir, catalog, records, publish);
  else
    publish(
      catalog.project(
        "compare_artifact_versions",
        { from: a.version, to: b.version, changes },
        { ...ctx, revision: 2, phase: "ready" },
      ),
    );
  await pages[1].context().setOffline(false);
  await pages[1].goto(host.url + "?view=vue");
  for (const p of pages.slice(0, 2)) {
    await p.locator('article[data-phase="ready"]').waitFor();
    await p.reload();
    await p.locator('article[data-phase="ready"]').waitFor();
    assert.equal(await p.locator("article").count(), 1);
  }
  assert.deepEqual(opened, []);
  await pages[1].locator("summary").click();
  for (const p of pages.slice(0, 2)) {
    for (const record of records) {
      await p
        .getByText(record.marker, { exact: false })
        .filter({ visible: true })
        .first()
        .waitFor();
      await p
        .getByRole("button", { name: "v" + record.version, exact: true })
        .click();
      await p.locator("output").filter({ hasText: record.marker }).waitFor();
    }
  }
  await pages[2].getByText(a.marker, { exact: false }).first().waitFor();
  assert.ok((await pages[2].locator("main").textContent()).includes(b.marker));
  assert.deepEqual(opened, [1, 2, 1, 2]);
  console.log(
    "PASS comparison: React, compact Vue, draft reload, offline completion, ready reload, version-bound previews and text fallback" +
      (loom ? " · Loom archive" : "") +
      (process.env.KERNEL_E2E_CONFIG ? " · live Kernel model" : ""),
  );
} finally {
  await browser?.close();
  await host?.close();
  await loom?.close();
  db.close();
  await rm(dir, { recursive: true, force: true });
}
