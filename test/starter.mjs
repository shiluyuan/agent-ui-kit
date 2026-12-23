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
    AGENT_FRAMEWORK: process.env.AGENT_FRAMEWORK,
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
    await checkDraft(page, url);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "PASS starter",
      viewport.width,
      "echo, Markdown, second turn, reload, reset, origin, sidebar, selection, width, slow send/reset, rejection and IME",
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

// Hold the request before the real host sees it. No sleeps or assumptions
// about the worker's latency: edit the field before releasing the receipt.
async function pending(page, path, start, edit) {
  const gate = Promise.withResolvers();
  await page.route(
    path,
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    const [request] = await Promise.all([page.waitForRequest(path), start()]);
    await edit(request.postDataJSON());
  } finally {
    gate.resolve();
  }
}

async function checkDraft(page, url) {
  const input = page.getByRole("textbox", { name: "消息" });
  const send = page.getByRole("button", { name: "发送 ↑" });
  const reset = page.getByRole("button", { name: /新会话/ });
  const run = url + "/run";
  const submit = () => input.press("Enter");
  for (const layout of ["主对话", "侧栏"]) {
    await page
      .getByRole("button", {
        name: layout === "主对话" ? "切换到主对话" : "移至侧栏",
      })
      .click();
    const first = layout + " 第一条";
    const next = layout + " 等待时写的下一条";
    await input.fill(first);
    await pending(page, run, submit, async (body) => {
      assert.deepEqual(body, { input: first });
      await input.fill(next);
    });
    await send.waitFor();
    assert.equal(await input.inputValue(), next);
    await page
      .locator("article.auk-assistant")
      .filter({ hasText: first })
      .waitFor();
  }

  // Re-typing identical text is a new edit even though the strings match.
  await input.fill("相同内容");
  await pending(page, run, submit, async () => {
    await input.fill("");
    await input.fill("相同内容");
  });
  await send.waitFor();
  assert.equal(await input.inputValue(), "相同内容");

  // Rejecting a request must not delete even an unedited draft.
  await page.route(run, (route) => route.fulfill({ status: 409, json: {} }), {
    times: 1,
  });
  await input.fill("被拒绝的内容");
  await submit();
  await page.getByText("会话已更新或正在执行，请核对后重试").waitFor();
  await send.waitFor();
  assert.equal(await input.inputValue(), "被拒绝的内容");

  // The connection can open successfully before the server accepts input.
  await page.route(
    run,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: '{"outcome":"failed"}\n',
      }),
    { times: 1 },
  );
  await submit();
  await page.getByText(/执行未完成/).waitFor();
  await send.waitFor();
  assert.equal(await input.inputValue(), "被拒绝的内容");

  // Composition started after sending. The first IME candidate has not yet
  // fired a change event when the receipt arrives.
  await input.fill("选词中");
  await pending(page, run, submit, () =>
    input.dispatchEvent("compositionstart"),
  );
  await send.waitFor();
  assert.equal(await input.inputValue(), "选词中");
  await input.evaluate((field) => {
    const enter = (init) =>
      field.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          bubbles: true,
          ...init,
        }),
      );
    enter({});
    field.form.requestSubmit();
    field.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    enter({ keyCode: 229 });
    enter({ repeat: true });
  });
  assert(await send.isVisible());
  await input.fill("正常发送");
  await submit();
  await send.waitFor();
  assert.equal(await input.inputValue(), "");

  // Block conflicting submissions while a reset is in flight. The user may
  // already be writing the first message for the new session.
  page.once("dialog", (dialog) => dialog.accept());
  await input.fill("即将清空");
  await pending(
    page,
    url + "/reset",
    () => reset.click(),
    async () => {
      await input.fill("新会话第一条");
      assert(await send.isDisabled());
      assert(await reset.isDisabled());
    },
  );
  await page.getByRole("heading").waitFor();
  assert.equal(await input.inputValue(), "新会话第一条");
}
