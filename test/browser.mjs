import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { start } from "../examples/serve.mjs";
import { verifyHistory } from "./history-browser.mjs";
import { verifyRequestCards } from "./request-cards.mjs";
import { findBrowserExecutable } from "./browser-executable.mjs";

const server = await start();
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://127.0.0.1:" + server.address().port);

  await page.getByRole("heading", { name: "总览" }).waitFor();
  assert.equal(await page.getByRole("button", { name: /总览/ }).count(), 1);
  assert.equal(await page.getByText("33", { exact: true }).count(), 1);
  assert.equal(await page.getByText("12", { exact: true }).count(), 1);
  assert.ok((await page.locator(".hub-preview-panel .auk").count()) > 0);

  await page.locator('button[data-tab="demos"]').click();
  await page.getByText("原来的 Demo，完整保留在同一个页面", { exact: true }).waitFor();
  const originalRoots = {
    agent: "#root",
    designer: ".canvas",
    workbench: "#app",
    solo: "#question",
    starter: ".studio",
    workspace: ".rail",
    devtools: ".aid-panel",
  };
  for (const demo of Object.keys(originalRoots)) {
    await page.locator(`button[data-demo="${demo}"]`).click();
    const frame = page.frame({ url: new RegExp(`/legacy/${demo}/`) });
    assert.ok(frame, `${demo} legacy frame should be loaded`);
    await frame.locator("body").waitFor();
    await frame.locator(originalRoots[demo]).waitFor();
  }

  await page.locator('button[data-tab="profiles"]').click();
  assert.equal(await page.locator(".hub-profile-grid button").count(), 12);
  await page.locator(".hub-profile-grid button", { hasText: "coding" }).click();
  await page.getByText("PROFILE / coding", { exact: true }).waitFor();

  await page.locator('button[data-tab="timeline"]').click();
  const slider = page.locator('.hub-stage-row input[type="range"]');
  const max = Number(await slider.getAttribute("max"));
  await slider.fill("1");
  assert.equal(
    await page.locator(".hub-stage-row span").innerText(),
    `1 / ${max} events`,
  );
  await page.getByRole("button", { name: "完成" }).click();
  assert.equal(await slider.inputValue(), String(max));

  await page.locator('button[data-tab="events"]').click();
  assert.ok((await page.locator(".hub-catalog-item").count()) >= 50);
  await page.locator(".hub-timeline-rail button").nth(1).click();
  assert.ok((await page.locator(".hub-event-detail pre").innerText()).length > 0);

  await page.locator('button[data-tab="workbench"]').click();
  await page.getByText("ACTIVITY STREAM", { exact: true }).waitFor();
  await page.locator('button[data-tab="fleet"]').click();
  await page.getByText("Background queue", { exact: true }).waitFor();

  await page.locator('button[data-tab="surfaces"]').click();
  await page.getByRole("button", { name: "提交 Surface Action" }).click();
  await page.getByText("ACTION RECORDED", { exact: true }).waitFor();

  await page.locator('button[data-tab="kernel"]').click();
  await page.getByText("Kernel 原生事实逐条映射", { exact: true }).waitFor();
  await page.getByText("connected", { exact: true }).waitFor();
  assert.equal(await page.locator(".hub-kernel-ledger button").count(), 11);
  assert.ok((await page.locator(".hub-kernel-preview .auk").count()) > 0);

  await page.locator('button[data-tab="config"]').click();
  await page.locator('.hub-config-controls input[type="range"]').fill("19");
  assert.equal(await page.locator(".hub-config-controls output").innerText(), "19px");
  await page.getByLabel("深色主题").check();
  assert.ok((await page.locator(".hub-config-preview [data-theme='dark']").count()) > 0);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  assert.deepEqual(errors, []);
  // Keep the standalone React/Vue regressions alongside the new Hub smoke test.
  await verifyRequestCards(browser);
  await verifyHistory(browser);
  console.log(
    "Chromium passed: unified hub tabs, profiles, timeline replay, event catalog, surface actions, config lab and mobile width",
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}

await import("./appearance-browser.mjs");
await import("./tool-cards-browser.mjs");
await import("./work-details-browser.mjs");
await import("./decisions-browser.mjs");
await import("./capabilities-browser.mjs");
await import("./draft-sync-browser.mjs");
