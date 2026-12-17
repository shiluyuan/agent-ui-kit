// KERNEL_DIR=... CHROMIUM_PATH=... node test/vue-starter-browser.mjs [server.mjs [chat|sidebar|floating|copilot]]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const app = resolve(
  process.argv[2] ||
    resolve(import.meta.dirname, "../examples/starter/server.mjs"),
);
const selected = process.argv[3];
const run = (template) => !selected || selected === template;
assert(
  !selected || ["chat", "sidebar", "floating", "copilot"].includes(selected),
);
process.env.AGENT_FRAMEWORK = "vue";

// Keep both frameworks subject to the same host and interaction checks.
if (run("chat")) await import("./starter.mjs");
if (run("sidebar")) await exercise("sidebar", checkSidebar);
if (run("copilot")) await exercise("copilot", checkLatePreview);
if (run("floating") || run("copilot")) await import("./embedded-browser.mjs");

async function exercise(template, check) {
  const { PATH, KERNEL_DIR, KERNEL_BIN, TMPDIR, CHROMIUM_PATH } = process.env;
  const server = spawn(process.execPath, [app], {
    env: {
      PATH,
      KERNEL_DIR,
      KERNEL_BIN,
      TMPDIR,
      PORT: "0",
      AGENT_FRAMEWORK: "vue",
      AGENT_TEMPLATE: template,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  let browser;
  try {
    const [line] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(20000) }),
      exit.then(() => [Buffer.from("")]),
    ]);
    const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(url, "Vue starter failed to start");
    browser = await chromium.launch({
      executablePath: CHROMIUM_PATH || "/usr/bin/chromium",
    });
    const page = await browser.newPage({
      viewport: { width: 1180, height: 760 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(10000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const doc = page.getByRole("textbox", { name: "文档正文" });
    const input = page.getByRole("textbox", { name: "消息", exact: true });
    await page.goto(url);
    await page
      .locator(
        'html[data-framework="vue"][data-template="' +
          template +
          '"] .workspace[data-mode="side"]',
      )
      .waitFor();
    await page.getByRole("heading").waitFor();
    await check({ page, url, button, doc, input });
    assert.deepEqual(errors, []);
    console.log("PASS Vue", template, check.name);
  } finally {
    await browser?.close();
    server.kill("SIGTERM");
    await exit;
  }
}

async function checkSidebar({ page, url, button, doc, input }) {
  await doc.fill("保留在文档里\n只发这里");
  await doc.evaluate((field) =>
    field.setSelectionRange(field.value.indexOf("只"), field.value.length),
  );
  await button("引用选区").click();
  await button("切换到主对话").click();
  assert.equal(page.url(), url + "/?mode=main");
  assert.equal(await input.inputValue(), "> 只发这里\n\n");
  const pending = page.waitForRequest(url + "/run");
  await input.press("Enter");
  assert.deepEqual((await pending).postDataJSON(), { input: "> 只发这里" });
  await page
    .locator("article.auk-assistant")
    .filter({ hasText: "只发这里" })
    .waitFor();
  await page.reload();
  await page.setViewportSize({ width: 320, height: 640 });
  await button("移至侧栏").click();
  assert.equal(page.url(), url + "/");
  await button("收起对话").click();
  await doc.fill("手机上的未发送文档");
  await button("展开对话").click();
  await page.locator("article.auk-assistant").waitFor();
  await button("收起对话").click();
  assert.equal(await doc.inputValue(), "手机上的未发送文档");
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
}

async function checkLatePreview({ page, url, button, doc, input }) {
  // Exercise the model preview branch offline. Only the browser sees these
  // fixtures. The server still uses the local echo worker and its real receipts.
  await page.route(url + "/state", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), backend: "fixture" },
    });
  });
  await page.reload();
  await page.locator(".engine").filter({ hasText: "fixture" }).waitFor();
  const original = "旧文档里的一段话";
  await doc.fill(original);
  await doc.evaluate((field) => field.select());
  await button("改写选区").click();
  await input.fill("调整语序");
  // A terminal success without a matching assistant event cannot create an edit.
  await page.route(
    url + "/run",
    (route) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: '{"outcome":"succeeded"}\n',
      }),
    { times: 1 },
  );
  await input.press("Enter");
  await page.getByText(/没有可预览的建议/).waitFor();
  assert.equal(await input.inputValue(), "调整语序");
  assert.equal(await button("应用修改").count(), 0);

  // Tags are plain text both before and after explicit application.
  const replacement = "第一行\n<mark>保留原样</mark>";
  const release = Promise.withResolvers();
  await page.route(
    url + "/run",
    async (route) => {
      const response = await route.fetch();
      const lines = (await response.text()).trimEnd().split("\n");
      const body =
        lines
          .map((line) => {
            const record = JSON.parse(line);
            const event = record.event;
            if (
              event?.type === "message.completed" &&
              event.data.role === "assistant"
            ) {
              event.data.text = "```text\n" + replacement + "\n```";
            }
            return JSON.stringify(record);
          })
          .join("\n") + "\n";
      await release.promise;
      await route.fulfill({ response, body });
    },
    { times: 1 },
  );
  try {
    await Promise.all([
      page.waitForRequest(url + "/run"),
      input.press("Enter"),
    ]);
    await input.fill("下一条草稿");
  } finally {
    release.resolve();
  }
  const suggestion = page.getByRole("textbox", { name: "建议内容" });
  await suggestion.waitFor();
  assert.equal(await suggestion.inputValue(), replacement);
  assert.equal(await page.locator("mark").count(), 0);
  assert.equal(await doc.inputValue(), original);
  await button("应用修改").click();
  assert.equal(await doc.inputValue(), replacement);
  await button("撤销修改").click();
  assert.equal(await doc.inputValue(), original);
  assert.equal(await input.inputValue(), "下一条草稿");
}
