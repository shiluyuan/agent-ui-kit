import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { start } from "../examples/serve.mjs";
const server = await start(),
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
try {
  const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.getByRole("button", { name: "允许一次" }).waitFor();
  const root = page.locator(".auk").first();
  await page.getByLabel("大字号").check();
  assert.equal(
    await root.evaluate((el) => getComputedStyle(el).fontSize),
    "18px",
  );
  await page.getByLabel("深色").check();
  assert.equal(await root.getAttribute("data-theme"), "dark");
  await page.getByLabel("工具过程").uncheck();
  assert.equal(await root.locator(".auk-process").count(), 0);
  await page.getByRole("button", { name: "允许一次" }).click();
  assert.equal(await page.getByRole("button", { name: "允许一次" }).count(), 0);
  await page.getByRole("textbox", { name: "消息" }).fill("来自宿主的消息");
  await page.getByRole("textbox", { name: "消息" }).press("Enter");
  await page.getByText("来自宿主的消息", { exact: true }).waitFor();
  await page.getByText("后台任务与子 Agent", { exact: true }).click();
  await page.getByRole("navigation", { name: "Agent 执行" }).waitFor();
  await page.setViewportSize({ width: 375, height: 780 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "Chromium passed: theme, font, display policy, approval, composer, background runs and mobile width",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
