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
import { projectArk } from "@shiluyuan/agent-ui-kit/adapters/ark";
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
        viewport: { width: view === "vue" ? 360 : 1280, height: 800 },
      });
      await page.goto(host.url + "?view=" + view);
      return page;
    }),
  );
  const publish = (d) => {
    journal.publish("loom", d);
    host.flush();
  };
  let sequence = 0;
  function ark(type, data, runId) {
    for (const draft of projectArk(type, data, {
      runId,
      sourceSequence: ++sequence,
    }))
      publish(draft);
  }
  const jobs = ["Build report", "Check report"].map((title, i) => ({
    id: "job-" + i,
    title,
    status: "running",
  }));
  for (const job of jobs) {
    ark("run.started", { botId: job.id }, job.id);
    ark("job.created", { job }, job.id);
  }
  const longLine = "export const report = '" + "x".repeat(600) + "';";
  ark(
    "message.committed",
    {
      message: {
        id: "code",
        role: "assistant",
        content: ["```js", longLine, "```"].join("\n"),
      },
    },
    jobs[0].id,
  );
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
  await pages[1].context().setOffline(true);
  host.disconnectStreams();
  ark("job.ended", { job: { ...jobs[0], status: "succeeded" } }, jobs[0].id);
  ark("job.ended", { job: { ...jobs[1], status: "cancelled" } }, jobs[1].id);
  publish({
    runId: jobs[1].id,
    type: "usage.observed",
    data: {
      observationId: "last",
      revision: 1,
      scope: "run",
      mode: "snapshot",
      counts: { input: "0", output: null },
      final: false,
    },
  });
  ark("run.ended", { outcome: "cancelled" }, jobs[1].id);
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
  await pages[0].locator('article[data-phase="ready"]').waitFor();
  assert.equal(await pages[1].locator('article[data-phase="draft"]').count(), 1);
  await pages[1].context().setOffline(false);
  // Catch up while the sidebar stays mounted, before testing a separate reload.
  await pages[1].locator('article[data-phase="ready"]').waitFor();
  for (const p of pages.slice(0, 2)) {
    await p.locator('article[data-phase="ready"]').waitFor();
    await p.reload();
    await p.locator('article[data-phase="ready"]').waitFor();
    assert.equal(await p.locator("article[data-phase]").count(), 1);
    for (const [title, status] of [
      ["Build report", "succeeded"],
      ["Check report", "cancelled"],
    ]) {
      const row = p
        .locator("section.auk-card")
        .filter({ has: p.getByText(title, { exact: true }) });
      assert.equal(await row.count(), 1);
      await row.locator('[data-status="' + status + '"]').waitFor();
    }
    const code = p.locator("pre").filter({ hasText: longLine });
    await code.waitFor();
    assert.ok(
      await code.evaluate((e) => {
        e.scrollLeft = 50;
        return (
          e.scrollLeft > 0 &&
          document.documentElement.scrollWidth <= window.innerWidth
        );
      }),
    );
    for (const [field, expected] of [
      ["input", "0"],
      ["output", "Result unknown"],
    ]) {
      assert.equal(
        await p
          .locator("dl div")
          .filter({ has: p.getByText(field, { exact: true }) })
          .locator("dd")
          .textContent(),
        expected,
      );
    }
  }
  assert.deepEqual(opened, []);
  await pages[1].locator("article[data-phase] summary").click();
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
    "PASS comparison: React, compact Vue, draft reload, offline completion, ready reload, version-bound previews, concurrent tasks, usage, code scrolling and text fallback" +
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
