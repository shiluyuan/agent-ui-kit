import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { openJournal } from "../examples/sqlite-host.mjs";
import { verifyVueControls } from "./vue-controls-browser.mjs";
import { openBrowserHost } from "./browser-host.mjs";
const db = new DatabaseSync(":memory:");
const journal = openJournal(db);
const sessionId = "cards",
  attempts = [];
let host, browser;
const emit = (type, data) => {
  journal.publish(sessionId, { runId: "run", type, data });
  host?.flush();
};
try {
  emit("reasoning.delta", {
    messageId: "m",
    text: "Draft",
    visibility: "public-summary",
  });
  for (const callId of ["a", "b"])
    emit("tool.started", { callId, name: "lookup", input: { callId } });
  host = await openBrowserHost({
    journal,
    sessionId,
    app: "test/host-cards/app.mjs",
    handleRequest(url, _req, res) {
      if (!["/authorize", "/preview"].includes(url.pathname)) return false;
      const q = url.searchParams;
      assert.equal(q.get("sessionId"), sessionId);
      assert.equal(q.get("artifactId"), "file");
      assert.ok(["1", "2"].includes(q.get("version")));
      if (url.pathname === "/authorize" && !attempts.length)
        res.statusCode = 403;
      attempts.push(url.pathname + " " + q.get("version"));
      res.end("Revision " + q.get("version"));
      return true;
    },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  await verifyVueControls(browser);
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(host.url);
  await tab.getByText("Draft", { exact: true }).waitFor();
  const tools = tab.locator('[data-kind="tool"]');
  await tools.nth(1).waitFor();
  emit("reasoning.completed", {
    messageId: "m",
    text: "Public final",
    visibility: "public-summary",
  });
  emit("tool.completed", {
    callId: "b",
    status: "failed",
    error: "Lookup failed",
  });
  emit("tool.completed", {
    callId: "a",
    status: "succeeded",
    output: { count: 0 },
  });
  for (const version of [1, 2])
    emit("artifact.saved", {
      artifactId: "file",
      version,
      title: "Report",
      mediaType: "text/html",
    });
  await tab.getByRole("button", { name: "Toggle summary" }).click();
  assert.equal(await tab.locator('[data-kind="reasoning"]').count(), 0);
  await tab.getByRole("button", { name: "Toggle summary" }).click();
  await tab.getByText("Public final", { exact: true }).waitFor();
  await tab.getByRole("button", { name: "Toggle custom output" }).click();
  await tab.locator("output").getByText('{"count":0}').waitFor();
  await tab.reload();
  await tab.getByText("Public final", { exact: true }).waitFor();
  await tab.getByRole("alert").getByText("Lookup failed").waitFor();
  const card = (v) =>
    tab.locator('[data-kind="artifact"]').filter({ hasText: "v" + v });
  await card(2).waitFor();
  assert.equal(await tools.count(), 2);
  await card(1).getByRole("button").click();
  await card(1).getByRole("alert").waitFor();
  for (const v of [1, 2]) {
    await card(v).getByRole("button").click();
    await tab
      .frameLocator('iframe[title="Artifact workspace"]')
      .getByText("Revision " + v, { exact: true })
      .waitFor();
  }
  assert.deepEqual(attempts, [
    "/authorize 1",
    "/authorize 1",
    "/preview 1",
    "/authorize 2",
    "/preview 2",
  ]);
  assert.deepEqual(errors, []);
  console.log(
    "PASS Vue public summary, concurrent tools, custom rendering, archive versions, error retry and reload",
  );
} finally {
  await browser?.close();
  await host?.close();
  db.close();
}
