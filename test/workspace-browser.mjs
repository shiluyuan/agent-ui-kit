// KERNEL_DIR=/path/to/distribution CHROMIUM_PATH=/path/to/chromium node test/workspace-browser.mjs [installed server.mjs]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const app = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(import.meta.dirname, "../examples/workspace/server.mjs");
const { PATH, KERNEL_DIR, KERNEL_BIN, TMPDIR, CHROMIUM_PATH } = process.env;
assert(KERNEL_DIR, "Set KERNEL_DIR to the Kernel distribution");
const dir = await mkdtemp(join(tmpdir(), "workspace-browser-"));
const errors = [];
let browser, server, exit;
async function start(kernel = KERNEL_DIR) {
  server = spawn(process.execPath, [app], {
    env: {
      PATH,
      AGENT_FRAMEWORK: process.env.AGENT_FRAMEWORK ?? "react",
      AGENT_TEMPLATE: process.env.AGENT_TEMPLATE ?? "workspace",
      KERNEL_DIR: kernel,
      KERNEL_BIN:
        KERNEL_BIN ||
        resolve(
          KERNEL_DIR,
          existsSync(join(KERNEL_DIR, "bin/agent-kernel"))
            ? "bin"
            : "target/release",
          "agent-kernel",
        ),
      TMPDIR,
      PORT: "0",
      HOST_DB: join(dir, "history.sqlite"),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  exit = once(server, "exit");
  const [line] = await Promise.race([
    once(server.stdout, "data", { signal: AbortSignal.timeout(20000) }),
    exit.then(() => [Buffer.from("")]),
  ]);
  const url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert(url, "Workspace did not start");
  return url;
}
async function stop() {
  server.kill("SIGTERM");
  const [code] = await exit;
  server = undefined;
  assert.equal(code, 0);
}

try {
  browser = await chromium.launch({
    executablePath: CHROMIUM_PATH || "/usr/bin/chromium",
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(10000);
  page.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = page.getByRole("textbox", { name: "消息", exact: true });
  const answer = (text) =>
    page.locator("article.auk-assistant").filter({ hasText: text });
  const fits = () =>
    page.evaluate(() => document.body.scrollWidth <= innerWidth);
  const url = await start();
  await page.goto(url);
  await page.getByRole("heading", { name: "开始一段新对话" }).waitFor();
  if (process.env.AGENT_FRAMEWORK === "vue") {
    // Fail instead of accidentally exercising the server's React default.
    await page.locator("#root[data-v-app] > .studio").waitFor();
  }
  await input.fill("输入法");
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  await input.dispatchEvent("compositionend");
  await input.fill("换行");
  await input.press("Shift+Enter");
  assert.equal(await input.inputValue(), "换行\n");
  await page
    .getByRole("combobox", { name: "过程展示" })
    .selectOption("professional");
  await input.fill("项目进展");
  await input.press("Enter");
  await answer("项目进展").waitFor();
  await button("项目进展").waitFor();
  assert.equal(await page.locator("article.auk-user").count(), 1);

  // Pause one real start request while editing its successor and switching sessions.
  const held = page.waitForRequest(url + "/run");
  const release = Promise.withResolvers();
  await page.route(
    "**/run",
    async (route) => {
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await input.fill("第二轮");
  await button("发送 ↑").click();
  await held;
  await input.fill("草稿 A");
  await button("新建会话").click();
  await page.getByRole("heading").waitFor();
  assert.equal(await input.inputValue(), "");
  await input.fill("另一条会话");
  await button("移至侧栏").click();
  assert.equal(await input.inputValue(), "另一条会话");
  assert.equal(
    await page.getByRole("combobox", { name: "过程展示" }).inputValue(),
    "professional",
  );
  await input.press("Enter");
  await answer("另一条会话").waitFor();
  await input.fill("草稿 B");
  const received = page.waitForResponse((r) => r.url() === url + "/run");
  release.resolve();
  assert.equal((await received).status(), 202);
  assert.equal(await input.inputValue(), "草稿 B");
  await button("项目进展").click();
  await answer("第二轮").waitFor();
  assert.equal(await input.inputValue(), "草稿 A");
  assert.equal(await page.locator("article.auk-assistant").count(), 2);
  await button("另一条会话").click();
  await answer("另一条会话").waitFor();
  assert.equal(await input.inputValue(), "草稿 B");
  assert.equal(await answer("项目进展").count(), 0);
  assert(await fits());

  await page.setViewportSize({ width: 375, height: 740 });
  await button("收起对话").click();
  const note = page.getByRole("textbox", { name: "笔记正文" });
  await note.fill("私人笔记");
  await button("展开对话").click();
  await button("切换到主对话").click();
  assert.equal(await input.inputValue(), "草稿 B");
  assert(await fits());
  await page.reload();
  await answer("另一条会话").waitFor();
  assert.equal(await input.inputValue(), "");
  // A server-side commit followed by a lost HTTP receipt must not duplicate
  // the message when the user retries with the same clientRequestId.
  await page.route(
    "**/run",
    async (route) => {
      const committed = await route.fetch();
      assert.equal(committed.status(), 202);
      await route.abort();
    },
    { times: 1 },
  );
  await input.fill("回执丢失");
  await button("发送 ↑").click();
  await page.getByRole("alert").filter({ hasText: "未确认送达" }).waitFor();
  await answer("回执丢失").waitFor();
  assert.equal(await input.inputValue(), "回执丢失");
  await button("项目进展").click();
  await answer("第二轮").waitFor();
  assert.equal(await input.inputValue(), "");
  await button("另一条会话").click();
  await answer("回执丢失").waitFor();
  assert.equal(await input.inputValue(), "回执丢失");
  const retried = page.waitForResponse((r) => r.url() === url + "/run");
  await button("发送 ↑").click();
  assert.equal((await (await retried).json()).created, false);
  await page.waitForFunction(
    () => !document.querySelector(".composer textarea").value,
  );
  assert.equal(await answer("回执丢失").count(), 1);
  const crossOrigin = await page.request.post(url + "/run", {
    headers: { Origin: "https://example.invalid" },
    data: {},
  });
  assert.equal(crossOrigin.status(), 403);
  // The local demo has a single owner. Simulate an embedding host denying
  // history access and ensure neither cached messages nor sending are enabled.
  for (const [status, message] of [
    [401, "请重新登录"],
    [403, "没有此会话的访问权限"],
  ]) {
    await page.route("**/history?**", (route) => route.fulfill({ status }), {
      times: 1,
    });
    await page.reload();
    await page.getByRole("status").filter({ hasText: message }).waitFor();
    await input.fill("权限未恢复");
    assert(await button("发送 ↑").isDisabled());
    assert.equal(await page.locator("article.auk-message").count(), 0);
  }
  await page.reload();
  await answer("回执丢失").waitFor();
  await page.goto("about:blank");
  await stop();
  await page.goto((await start()) + "/?mode=side");
  await button("项目进展").click();
  await answer("第二轮").waitFor();
  assert.equal(await page.locator("article.auk-user").count(), 2);
  assert.equal(await page.locator("article.auk-assistant").count(), 2);
  assert(await fits());
  await page.goto("about:blank");
  await stop();
  // A temporary, deterministic bridge requests approval and a text answer
  // through the actual worker. Never replace the shipped echo bridge.
  await mkdir(join(dir, "examples"));
  await writeFile(
    join(dir, "examples", "echo-bridge.mjs"),
    "(" + decisionBridge.toString() + ")()",
  );
  await page.goto(await start(dir));
  await button("新建会话").click();
  await input.fill("需要确认");
  await button("发送 ↑").click();
  await button("允许一次").click();
  await page.locator('[data-kind="interaction"] textarea').fill("确认答案");
  await button("提交回答").click();
  await answer("已确认答案").waitFor();
  await input.fill("停止当前任务");
  await button("发送 ↑").click();
  await button("允许一次").waitFor();
  await button("停止").click();
  await button("发送 ↑").waitFor();
  assert.equal(await button("允许一次").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    `PASS ${process.env.AGENT_FRAMEWORK ?? "react"} workspace desktop/mobile, live SSE, parallel sessions, IME, draft isolation, sidebar, SQLite restart, idempotent retry, access control, approval, answers and stop`,
  );
} finally {
  await browser?.close();
  if (server) await stop();
  await rm(dir, { recursive: true, force: true });
}

async function decisionBridge() {
  const { createInterface } = await import("node:readline");
  const send = (frame) => console.log(JSON.stringify(frame));
  for await (const line of createInterface({ input: process.stdin })) {
    const frame = JSON.parse(line);
    if (frame.op === "prepare")
      send({ op: "ready", version: 1, sessionId: "test" });
    if (frame.op === "run") {
      send({ op: "accepted" });
      send({
        op: "ask",
        kind: "approval",
        data: {
          requestId: "check",
          title: "允许继续？",
          callId: "call",
          options: [
            { id: "yes", label: "允许一次", effect: "allow", scope: "once" },
          ],
        },
      });
    }
    if (frame.op === "reply" && frame.id === "check") {
      if (frame.data?.optionId !== "yes") throw Error("Approval not granted");
      send({
        op: "ask",
        kind: "interaction",
        data: {
          requestId: "answer",
          title: "请补充说明",
          questions: [
            { id: "text", kind: "text", prompt: "说明", required: true },
          ],
        },
      });
    }
    if (frame.op === "reply" && frame.id === "answer") {
      if (frame.data?.answers?.text !== "确认答案") throw Error("Wrong answer");
      send({
        op: "event",
        type: "message.completed",
        data: { messageId: "summary", role: "assistant", text: "已确认答案" },
      });
      send({ op: "end", outcome: "succeeded" });
    }
  }
}
