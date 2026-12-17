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
    KERNEL_BIN: process.env.KERNEL_BIN,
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
    await checkPanel(page, url, viewport.width);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "PASS starter",
      viewport.width,
      "echo, Markdown, second turn, reload, reset, origin, sidebar, selection, draft and width",
    );
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await exit;
}

async function checkPanel(page, url, width) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const message = page.getByRole("textbox", { name: "消息" });
  const document = page.getByRole("textbox", { name: "文档正文" });
  const narrow = width <= 680;
  let sent = 0;
  page.on("request", (request) => {
    if (request.url() === url + "/run") sent++;
  });
  await message.fill("请提炼重点");
  await button("移至侧栏").click();
  assert.equal(page.url(), url + "/?mode=side");
  assert.equal(await message.inputValue(), "请提炼重点");
  if (narrow) {
    assert.equal(await document.isVisible(), false);
    await button("收起对话").click();
  } else {
    const divider = page.getByRole("separator", { name: "侧栏宽度" });
    const initial = Number(await divider.getAttribute("aria-valuenow"));
    await divider.press("ArrowLeft");
    assert.equal(
      Number(await divider.getAttribute("aria-valuenow")),
      initial + 16,
    );
  }
  await document.fill("草稿".repeat(2000));
  await document.evaluate((field) => field.select());
  await page.getByText(/超过消息长度上限/).waitFor();
  assert(await button("引用选区").isDisabled());
  assert.equal(
    await page.locator('textarea[aria-label="消息"]').inputValue(),
    "请提炼重点",
  );
  await document.fill("私有上下文，不应发送。\n第一项\n第二项");
  await document.press("Control+Home");
  await document.press("ArrowDown");
  await document.press("Control+Shift+End");
  await button("引用选区").click();
  const draft = "请提炼重点\n\n> 第一项\n> 第二项\n\n";
  assert.equal(await message.inputValue(), draft);
  await button("收起对话").click();
  await button("展开对话").click();
  await button("切换到主对话").click();
  assert.equal(await message.inputValue(), draft);
  assert.equal(sent, 0);
  await message.press("Enter");
  await button("移至侧栏").click();
  const answer = page.locator("article.auk-assistant");
  await answer.filter({ hasText: "第二项" }).waitFor();
  assert.equal(sent, 1);
  assert(!(await answer.innerText()).includes("私有上下文"));
  assert.equal(await page.locator("article.auk-user").count(), 1);
  await page.reload();
  await button("切换到主对话").waitFor();
  await answer.filter({ hasText: "第二项" }).waitFor();
  assert.equal(sent, 1);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /新会话/ }).click();
  await page.getByRole("heading").waitFor();
}
