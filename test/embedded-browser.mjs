// KERNEL_DIR=/path/to/kernel [AGENT_FRAMEWORK=vue] node test/embedded-browser.mjs [server.mjs] [template]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { consumeReply } from "../examples/starter/transport.js";
import {
  captureSelection,
  applySuggestion,
  proposalText,
} from "../examples/starter/copilot.js";

const source = "草稿🌱请润色这段话。\n仅供内部参考";
const selected = "请润色这段话。";
const start = source.indexOf(selected);
const end = start + selected.length;
const range = captureSelection(source, start, end, 5);
assert(Object.isFrozen(range));
assert.equal(range.original, selected);
assert.equal(captureSelection(source, start, start, 5), null);
assert.equal(captureSelection(source, start - 1, end, 5), null); // split emoji
assert.equal(applySuggestion(source, 6, range, "修改"), null);
assert.equal(applySuggestion("x" + source, 5, range, "修改"), null);
assert.equal(applySuggestion(source, 5, range, "  "), null);
assert.equal(proposalText("```text\n改进\n```"), "改进");

// A late final from another run, a commentary entry or a truncated journal
// must never authorize a change, even if some matching events were received.
async function reply(outcome) {
  const message = (runId, role, text, phase) => ({
    event: { runId, type: "message.completed", data: { role, text, phase } },
  });
  const records = [
    message("this", "user", selected),
    message("this", "assistant", "结果", "final_answer"),
    message("other", "assistant", "无关回复"),
    message("this", "assistant", "说明", "commentary"),
  ];
  if (outcome) records.push({ outcome });
  const body = records.map((row) => JSON.stringify(row) + "\n").join("");
  let receipts = 0;
  const result = await consumeReply(
    new Response(body),
    selected,
    () => {},
    () => receipts++,
  );
  assert.equal(receipts, 1);
  return result.answer;
}
assert.equal(await reply("succeeded"), "结果");
assert.equal(await reply("failed"), undefined);
await assert.rejects(reply(), /连接中断/);

const dir = process.env.KERNEL_DIR;
assert(dir, "Set KERNEL_DIR to the Kernel distribution");
const app = process.argv[2]
  ? resolve(process.argv[2])
  : fileURLToPath(new URL("../examples/starter/server.mjs", import.meta.url));
const framework = process.env.AGENT_FRAMEWORK || "react";
const templates = process.argv[3] ? [process.argv[3]] : ["floating", "copilot"];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
});
try {
  for (const template of templates) await checkTemplate(template);
} finally {
  await browser.close();
}

async function checkTemplate(template) {
  const check = { floating, copilot, sidebar }[template];
  assert(check, "Expected floating, copilot or sidebar");
  const server = spawn(process.execPath, [app], {
    env: {
      PATH: process.env.PATH,
      KERNEL_DIR: resolve(dir),
      KERNEL_BIN: process.env.KERNEL_BIN,
      PORT: "0",
      TMPDIR: process.env.TMPDIR,
      AGENT_FRAMEWORK: framework,
      AGENT_TEMPLATE: template,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exit = once(server, "exit");
  try {
    const [line] = await Promise.race([
      once(server.stdout, "data", { signal: AbortSignal.timeout(20000) }),
      exit.then(() => [""]),
    ]);
    const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(url, "Starter failed to bind");
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 375, height: 755 },
    ]) {
      const page = await browser.newPage({ viewport });
      const errors = [],
        requests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const run = url + "/run";
      page.on("request", (request) => {
        if (request.url() === run) requests.push(request.postDataJSON().input);
      });
      page.setDefaultTimeout(8000);
      await page.goto(url);
      await page.locator(".engine").filter({ hasText: "本地回显" }).waitFor();
      assert.equal(
        await page.locator("html").getAttribute("data-template"),
        template,
      );
      assert.equal(
        await page.locator("html").getAttribute("data-framework"),
        framework,
      );
      const button = (name) => page.getByRole("button", { name, exact: true });
      // The host uses one session. Start both viewport runs from an empty chat.
      const reset = page.getByRole("button", { name: /新会话/ });
      if (await reset.isEnabled()) {
        page.once("dialog", (dialog) => dialog.accept());
        await reset.click();
        await page.locator(".welcome").waitFor({ state: "attached" });
      }
      await check({
        page,
        run,
        requests,
        button,
        mobile: viewport.width <= 680,
        input: page.getByRole("textbox", { name: "消息" }),
        editor: page.locator('textarea[aria-label="文档正文"]'),
      });
      assert.deepEqual(errors, []);
      await fits(page);
      await page.close();
      console.log("PASS", framework, template, viewport.width);
    }
  } finally {
    server.kill("SIGTERM");
    await exit;
  }
}

async function fits(page) {
  assert(
    await page.evaluate(
      () =>
        document.body.scrollWidth <= innerWidth &&
        document.body.scrollHeight <= innerHeight,
    ),
  );
}

async function select(editor) {
  await editor.focus();
  await editor.evaluate(
    (field, [a, b]) => field.setSelectionRange(a, b),
    [start, end],
  );
}

async function focused(field) {
  await field
    .page()
    .waitForFunction(
      (element) => element === document.activeElement,
      await field.elementHandle(),
    );
}

async function sidebar({ page, button, input }) {
  await input.fill("保留草稿");
  await button("切换到主对话").click();
  assert(page.url().endsWith("/?mode=main"));
  await button("移至侧栏").click();
  assert(page.url().endsWith("/"));
  assert.equal(await input.inputValue(), "保留草稿");
  await page.reload();
  await button("切换到主对话").waitFor();
}

// Keep the draft editable while the actual Kernel worker has yet to receive
// the request. A UI transition must neither duplicate nor cancel the call.
async function hold(page, run, input, edit) {
  const gate = Promise.withResolvers();
  await page.route(
    run,
    async (route) => {
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await Promise.all([page.waitForRequest(run), input.press("Enter")]);
    await edit();
  } finally {
    gate.resolve();
  }
}

async function floating({
  page,
  run,
  requests,
  button,
  mobile,
  input,
  editor,
}) {
  const launch = button("打开助手");
  const panel = page.getByRole("dialog", { name: "文档助手" });
  assert(!(await panel.isVisible()));
  await launch.click();
  await focused(input);
  const box = await panel.boundingBox();
  await fits(page);
  if (mobile) {
    assert(!(await editor.isVisible()));
    assert.equal(box.width, page.viewportSize().width);
  } else {
    await button("移至左侧").click();
    assert((await panel.boundingBox()).x < box.x);
    await button("移至右侧").click();
    assert.equal((await panel.boundingBox()).x, box.x);
  }
  await input.fill("请整理");
  await input.dispatchEvent("compositionstart");
  await input.press("Escape");
  assert(await panel.isVisible());
  await input.dispatchEvent("compositionend");
  await input.press("Escape");
  await focused(launch);
  assert(!(await panel.isVisible()));
  await editor.fill(source);
  await select(editor);
  await button("引用选区").click();
  await focused(input);
  assert.equal(await input.inputValue(), "请整理\n\n> " + selected + "\n\n");
  assert.equal(requests.length, 0);
  await hold(page, run, input, async () => {
    await input.fill("下一条草稿");
    await button("关闭助手").click();
    await focused(launch);
  });
  await page.locator("article.auk-assistant").waitFor({ state: "attached" });
  assert(!(await panel.isVisible()));
  await launch.click();
  await focused(input);
  await button("发送 ↑").waitFor();
  assert.equal(await input.inputValue(), "下一条草稿");
  assert.deepEqual(requests, ["请整理\n\n> " + selected]);
}

async function copilot({ page, run, requests, button, mobile, input, editor }) {
  const rewrite = button("改写选区");
  const send = button("发送 ↑");
  const preview = page.getByRole("textbox", { name: "建议内容" });
  const apply = button("应用修改");
  const undo = button("撤销修改");
  const edit = async () => {
    if (mobile) await button("收起对话").click();
  };
  const review = async () => {
    if (mobile) await button("展开对话").click();
  };
  const begin = async () => {
    await select(editor);
    await rewrite.click();
    await focused(input);
  };
  assert(await rewrite.isDisabled());
  await editor.fill("字".repeat(4000));
  await editor.evaluate((field) => field.select());
  await page
    .locator(".document small")
    .filter({ hasText: "超过消息长度上限" })
    .waitFor();
  assert(await rewrite.isDisabled());
  await editor.fill(source);
  await begin();
  assert((await input.inputValue()).trim());
  await input.fill("改".repeat(4000));
  assert(await send.isDisabled());
  await input.fill("再简洁一点");
  await edit();
  await editor.fill(source + "!");
  await editor.fill(source);
  await review();
  assert(await send.isDisabled());
  await input.press("Enter");
  await button("取消改写").click();
  assert.equal(requests.length, 0);
  await edit();
  await begin();
  assert.equal(await input.inputValue(), "再简洁一点");

  await page.route(run, (route) => route.fulfill({ status: 409, json: {} }), {
    times: 1,
  });
  await input.press("Enter");
  await page.getByText("会话已更新或正在执行，请核对后重试").waitFor();
  assert.equal(await input.inputValue(), "再简洁一点");
  assert(!(await preview.isVisible()));
  assert(requests[0].includes(selected) && requests[0].includes("再简洁一点"));
  assert(!requests[0].includes("内部") && !requests[0].includes("草稿"));

  // An acknowledged answer alone cannot create a preview when the host
  // subsequently reports failure. Exercise the actual echo stream to the end.
  await page.route(
    run,
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        '{"outcome":"succeeded"}',
        '{"outcome":"failed"}',
      );
      await route.fulfill({ response, body });
    },
    { times: 1 },
  );
  await input.press("Enter");
  await page.getByText(/执行未完成/).waitFor();
  assert(!(await preview.isVisible()));
  await send.waitFor();
  await input.fill("再试一次");

  // Changing and reverting text must still invalidate a pending proposal.
  await hold(page, run, input, async () => {
    assert(!(await preview.isVisible()));
    await edit();
    await editor.fill(source + "!");
    await editor.fill(source);
    await review();
  });
  await preview.waitFor();
  await preview.fill("过期内容");
  await page.getByText("文档已更改，请重新选择文字。").waitFor();
  assert(await apply.isDisabled());
  await button("放弃").click();
  await edit();
  assert.equal(await editor.inputValue(), source);
  await begin();
  await hold(page, run, input, () => input.fill("下一条草稿"));
  await preview.waitFor();
  await send.waitFor();
  assert.equal(await input.inputValue(), "下一条草稿");
  assert.equal(await preview.inputValue(), selected);
  assert(await apply.isDisabled());
  await preview.fill("替换为新内容 🌱");
  assert.equal(await editor.inputValue(), source);
  assert(await send.isDisabled());
  await fits(page);
  await apply.click();
  await focused(editor);
  assert.equal(
    await editor.inputValue(),
    source.replace(selected, "替换为新内容 🌱"),
  );
  await undo.click();
  assert.equal(await editor.inputValue(), source);
  assert(await undo.isDisabled());

  await begin();
  await input.press("Enter");
  await preview.fill("新版本");
  await apply.click();
  await editor.fill(source + " 后续手工修改");
  assert(await undo.isDisabled());
  assert.equal(requests.length, 5);
  assert(
    requests.every(
      (request) => request.includes(selected) && !request.includes("内部"),
    ),
  );
}
