import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";

const sessionId = "presentation";
async function exercise(browser, framework) {
  const db = new DatabaseSync(":memory:");
  const journal = openJournal(db);
  let sequence = 0;
  function kernel(type, data) {
    journal.commitFact({
      eventVersion: 1, executionId: "example", epoch: "first", runtimeSequence: String(++sequence),
      sessionId, scope: "run", runId: "main", type, data,
    });
  }
  const approved = [], opened = [], errors = [];
  let host, page;
  try {
    host = await openBrowserHost({
      journal, sessionId, app: "test/presentation-app.jsx",
      async handleRequest(url, req, res) {
        if (!["/approve", "/artifact"].includes(url.pathname)) return false;
        let body = "";
        for await (const chunk of req) body += chunk;
        const intent = JSON.parse(body);
        if (url.pathname === "/approve") {
          approved.push(intent);
          kernel("approval.resolved", { requestId: intent.requestId, optionId: intent.optionId });
          host.flush();
        } else opened.push(intent);
        res.end();
        return true;
      },
    });
    page = await browser.newPage({ viewport: { width: 1363, height: 936 } });
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    let streams = 0;
    page.on("request", (req) => { if (new URL(req.url()).pathname === "/stream") streams++; });
    await page.goto(host.url + "?" + framework);
    const welcome = page.getByRole("heading", { name: "Start searching" });
    await welcome.waitFor();
    const dock = page.locator(".auk-dock");
    const style = (selector, property) =>
      page.locator(selector).evaluate((el, prop) => getComputedStyle(el)[prop], property);
    assert.equal(await style(".auk-shell-main", "justifyContent"), "center");
    assert.equal(await style(".auk-dock", "position"), "static");
    const draft = page.getByRole("textbox", { name: "Message" });
    await draft.fill("unfinished draft");
    journal.publish(sessionId, { runId: "main", type: "run.started", data: {} });
    kernel("message.completed", { messageId: "prompt", role: "user", text: "Find the report" });
    kernel("tool.started", { callId: "t", name: "fetch report" });
    kernel("tool.completed", { callId: "t", name: "fetch report", status: "succeeded", output: "Found a report" });
    kernel("message.completed", { messageId: "reply", role: "assistant", text: "Report ready" });
    kernel("approval.requested", { requestId: "decision", title: "Permit export", options: [
      { id: "yes", label: "Allow export", effect: "allow", scope: "once" },
    ] });
    journal.publish(sessionId, { runId: "main", type: "artifact.saved", data: {
      artifactId: "report", version: 1, mediaType: "text/plain", title: "Report",
    } });
    host.flush();
    await page.getByText("Report ready", { exact: true }).waitFor();
    await welcome.waitFor({ state: "detached" });
    assert.equal(await style(".auk-dock", "position"), "sticky");
    assert.equal(await draft.inputValue(), "unfinished draft");

    const look = page.getByLabel("Appearance"), approval = page.getByRole("button", { name: "Allow export" });
    await approval.waitFor();
    await look.selectOption("chat");
    assert.equal(await style(".auk-user", "justifySelf"), "end");
    await look.selectOption("document");
    assert.equal(await style(".auk-user", "justifySelf"), "stretch");
    assert.equal(await page.getByText("Preview Report").count(), 0); // compact uses a link
    await page.getByRole("button", { name: "Switch preset" }).click();
    await page.getByText("Preview Report", { exact: true }).waitFor();
    await look.selectOption("research");
    assert.equal(await style(".auk-shell-grid", "display"), "grid");
    await look.selectOption("studio");
    assert.equal(await style(".auk-dock", "position"), "static");
    await look.selectOption("workbench");
    const left = page.locator(".auk-sidebar"), right = page.locator(".auk-inspector");
    const box = async (item) => { const b = await item.boundingBox(); assert.ok(b); return b; };
    const main = page.locator(".auk-shell-main");
    const sidebar = await box(left), center = await box(main), inspector = await box(right);
    assert.ok(sidebar.x + sidebar.width <= center.x + 1 && center.x + center.width <= inspector.x + 1);
    assert.match(await style(".auk-inspector", "backdropFilter"), /blur/);
    const summary = left.locator("summary");
    await summary.focus();
    await summary.press("Enter");
    assert.equal(await left.getAttribute("open"), null);
    assert.ok((await box(main)).width > center.width);
    await summary.press("Enter");

    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await style(".auk-shell-grid", "display"), "flex");
    assert.ok((await box(right)).y >= (await box(main)).y + (await box(main)).height - 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await draft.inputValue(), "unfinished draft");
    await dock.getByRole("button", { name: "Sources" }).waitFor();
    await page.locator("summary").filter({ hasText: "Process steps" }).click();
    await page.getByText("Found a report", { exact: true }).waitFor();
    await approval.click();
    await approval.waitFor({ state: "detached" });
    assert.equal(approved.length, 1);
    const { requestId, optionId, runId } = approved[0];
    assert.deepEqual({ requestId, optionId, runId }, { requestId: "decision", optionId: "yes", runId: "main" });
    const recorded = page.waitForResponse((response) => new URL(response.url()).pathname === "/artifact");
    await page.getByRole("button", { name: "Open artifact" }).click();
    await recorded;
    assert.deepEqual(opened, [{ sessionId, artifactId: "report", version: 1 }]);
    assert.equal(streams, 1);
    assert.deepEqual(errors, []);
  } finally {
    await page?.close();
    await host?.close();
    db.close();
  }
}
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
const browser = await chromium.launch({
  executablePath, args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"]) await exercise(browser, framework);
  console.log("PASS React and Vue appearance changes, three-column geometry, mobile reflow, one event stream, draft, approval and artifact actions");
} finally {
  await browser.close();
}
