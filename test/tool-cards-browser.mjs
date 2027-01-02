import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { projectWorkflowSnapshot } from "@shiluyuan/agent-ui-kit/adapters/workflow";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";

const db = new DatabaseSync(":memory:");
const journal = openJournal(db), sessionId = "sales", runId = "load";
const emit = (type, data) => journal.publish(sessionId, { type, runId, data });
emit("run.started", {});
for (const [name, output] of Object.entries({
  sales: { title: "Orders", columns: ["City", "Count"],
    rows: Array.from({ length: 12 }, (_, i) => ["City " + i, 12 - i]) },
  balance: { title: "Balance", points: [{ label: "Net", value: -7 }] },
  export: { title: "Annual report", resourceId: "report", version: 3 },
  preview: { title: "Source page", resourceId: "article", url: "https://invalid.example/" },
  receipt: { number: 123 },
  unknown: "<img src='https://invalid.example/' />",
})) {
  const callId = "call-" + name;
  emit("tool.started", { callId, name });
  emit("tool.completed", { callId, name, status: "succeeded", output });
}
const plan = {
  schemaVersion: 1, id: "private-flow", version: "v1", revision: 1, cancelled: false,
  status: "running", steps: [{ id: "private-query", status: "running" }],
};
const binding = { workflowId: plan.id, version: plan.version, runId,
  title: "Gather data", activityId: "plan", label: () => "Query" };
for (const event of [
  ...projectWorkflowSnapshot(plan, binding),
  ...projectWorkflowSnapshot({
    ...plan, revision: 2, status: "succeeded",
    steps: [{ id: "private-query", status: "succeeded" }],
  }, { ...binding, previous: plan }),
]) journal.publish(sessionId, event);
emit("run.status", { status: "succeeded" });
let host, browser;
try {
  host = await openBrowserHost({ journal, sessionId, app: "test/tool-cards-app.jsx" });
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
  browser = await chromium.launch({
    executablePath, args: ["--no-sandbox"],
  });
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage({ viewport: { width: 360, height: 790 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!r.url().startsWith(host.url + "/")) errors.push(r.url()); });
    await page.goto(host.url + "?" + framework);
    const button = name => page.getByRole("button", { name, exact: true });
    const table = page.getByRole("table", { name: "Orders" });
    await table.waitFor();
    const progress = page.getByRole("progressbar", { name: "Gather data" });
    await progress.waitFor();
    assert.equal(await progress.getAttribute("value"), "1");
    assert.equal(await progress.getAttribute("max"), "1");
    const planCard = page.locator(".auk-activity");
    assert.equal(await planCard.count(), 1);
    assert.match(await planCard.innerText(), /Query succeeded/);
    assert.doesNotMatch(await planCard.innerHTML(), /private-/);
    await planCard.locator("summary").click();
    await progress.waitFor({ state: "hidden" });
    await planCard.locator("summary").click();
    await progress.waitFor();
    const layout = await table.evaluate((el) => {
      const row = el.querySelector("tbody tr");
      return {
        fullWidth: Math.abs(row.getBoundingClientRect().width - el.parentElement.clientWidth) <= 1,
        neutral: getComputedStyle(row).color === getComputedStyle(el.closest(".auk")).color,
        highlighted: getComputedStyle(el.closest("details").querySelector("summary small")).color !==
          getComputedStyle(row).color,
      };
    });
    assert.deepEqual(layout, { fullWidth: true, neutral: true, highlighted: true });
    assert.equal(await table.locator("tbody tr").count(), 10);
    await button("Next").click();
    await table.getByText("City 11", { exact: true }).waitFor();
    assert.equal(await table.locator("tbody tr").count(), 2);
    await button("Count").press("Enter");
    await table.locator('th[aria-sort="ascending"]').waitFor();
    assert.equal(await table.locator("tbody td").first().innerText(), "City 11");
    await button("Count").click();
    await table.locator('th[aria-sort="descending"]').waitFor();
    assert.equal(await table.locator("tbody td").first().innerText(), "City 0");
    await page.getByText("Invoice 123", { exact: true }).waitFor();
    assert.match(await page.locator('[data-card="chart"]').innerText(), /Net[\s\S]*-7/);
    assert.equal(await page.locator("img,iframe,a[href]").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.opened), []);
    const file = button("Annual report");
    await file.evaluate(el => { el.click(); el.click(); });
    await page.waitForFunction(() => document.querySelector('[aria-busy="true"]'));
    assert.equal(await file.isDisabled(), true);
    await page.evaluate(() => window.finishAttempt());
    await page.getByRole("alert").waitFor();
    assert.doesNotMatch(await page.getByRole("alert").innerText(), /private/);
    await file.click();
    await page.getByRole("alert").waitFor({ state: "hidden" });
    await button("Source page").click();
    const request = { sessionId, runId, callId: "call-export", tool: "export",
      kind: "file", resourceId: "report", version: 3 };
    assert.deepEqual(await page.evaluate(() => window.opened), [request, request, {
      sessionId, runId, callId: "call-preview", tool: "preview", kind: "web", resourceId: "article",
    }]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.goto(host.url + "?" + framework + "&hidden");
    await page.locator(".auk").waitFor({ state: "attached" });
    assert.equal(await page.locator("[data-card], .auk-activity").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("PASS React and Vue tool cards, sorting, paging, resource retry, mobile and hidden modes");
} finally {
  await browser?.close();
  await host?.close();
  db.close();
}
