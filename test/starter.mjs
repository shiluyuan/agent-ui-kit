// KERNEL_DIR=/path/to/extracted-release node test/starter.mjs [installed server.mjs]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const dir = process.env.KERNEL_DIR;
assert(dir, "Set KERNEL_DIR to the Kernel distribution");
const app = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("../examples/starter/server.mjs", import.meta.url));
const server = spawn(process.execPath, [app], {
  env: {
    PATH: process.env.PATH,
    KERNEL_DIR: resolve(dir),
    PORT: "0",
    TMPDIR: process.env.TMPDIR,
  },
  stdio: ["ignore", "pipe", "inherit"],
});
const exit = once(server, "exit");
let browser;
try {
  const ready = once(server.stdout, "data", {
    signal: AbortSignal.timeout(20000),
  });
  const [line] = await Promise.race([
    ready,
    exit.then(() => [Buffer.from("")]),
  ]);
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert(url, "Starter failed to bind");
  for (const [origin, input, expected] of [
    ["https://example.invalid", "hello", 403],
    [url, "", 400],
    [url, "x".repeat(4001), 400],
  ]) {
    const res = await fetch(url + "/run", {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: JSON.stringify({ input }),
    });
    assert.equal(res.status, expected);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  });
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 755 },
  ]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await page
      .getByRole("heading", { name: "发一条消息，试试本地回显" })
      .waitFor();
    await page.getByRole("button", { name: "试试 Markdown" }).click();
    const input = page.getByRole("textbox", { name: "消息" });
    await input.press("Enter");
    await page
      .locator("article.auk-assistant strong")
      .filter({ hasText: "Markdown" })
      .waitFor();
    await input.fill("第二轮 🌱");
    await page.getByRole("button", { name: "发送 ↑" }).click();
    await page
      .locator("article.auk-assistant")
      .filter({ hasText: "第二轮 🌱" })
      .waitFor();
    await page.reload();
    await page.locator("article.auk-assistant").nth(1).waitFor();
    assert.equal(await page.locator("article.auk-user").count(), 2);
    assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /新会话/ }).click();
    await page.getByRole("heading").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "PASS starter",
      viewport.width,
      "echo, Markdown, second turn, reload, reset, origin checks",
    );
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await exit;
}
