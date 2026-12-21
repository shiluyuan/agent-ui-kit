// Fault injection never needs a model key or a network service.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { serveSolo } from "../examples/solo/server.mjs";
const dir = await mkdtemp(join(tmpdir(), "solo-recovery-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1120, height: 730 } });
page.setDefaultTimeout(6500);
const errors = [];
page.on("pageerror", (err) => errors.push(err.message));
const original = globalThis.fetch;
let calls = 0,
  accepted = 0,
  server;
const retry = page.locator("#recovery button");
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "https://opencode.ai/zen/go/v1/chat/completions");
  const body = JSON.parse(options.body);
  assert.ok(!options.body.includes("约定私文"));
  calls++;
  if (calls === 1 || calls === 3) return new Response("", { status: 503 });
  if (calls === 4)
    return new Response("", { status: 429, headers: { "retry-after": "2" } });
  if (calls === 5) throw new DOMException("time", "TimeoutError");
  const first = body.messages.at(-1).role === "user";
  if (!first) {
    assert.equal(body.messages.filter((m) => m.role === "tool").length, 1);
    assert.deepEqual(JSON.parse(body.messages.at(-1).content), {
      date: "2026-06-18",
      values: [7, 11, 24],
    });
  }
  accepted++;
  const message = first
    ? {
        role: "assistant",
        tool_calls: [
          {
            id: "select-1",
            type: "function",
            function: { name: "select_period", arguments: "{}" },
          },
        ],
      }
    : { role: "assistant", content: "42" };
  return Response.json({ choices: [{ message }] });
};
async function stop() {
  if (!server) return;
  const closed = once(server, "close");
  server.close();
  await closed;
  server = undefined;
}
async function restart(threadId = "original") {
  await stop();
  const host = await serveSolo({
    directory: dir,
    threadId,
    key: "injected-test",
  });
  server = host.server;
  await page.goto(host.url);
  await page.waitForFunction(
    () => !document.getElementById("recover").disabled,
  );
}
const wait = async (selector, text) =>
  page.locator(selector).filter({ hasText: text }).waitFor();
const error = async (code) => wait("#recovery", "HTTP " + code);
try {
  await restart();
  await page.click("#start");
  await error(503);
  assert.equal(calls, 1);
  await restart();
  await error(503);
  await retry.click();
  await page.waitForSelector("input[type=date]");
  await restart();
  assert.equal(calls, 2);
  await page.fill("input[type=date]", "2026-06-18");
  await page.click("button[type=submit]");
  await error(503);
  await restart();
  await error(503);
  assert.equal(await page.locator("input[type=date]").count(), 0);
  await retry.click();
  await error(429);
  assert.ok(await retry.isDisabled());
  await retry.click();
  await wait("#recovery", "可能再次计费");
  assert.ok(await retry.isDisabled());
  assert.equal(calls, 5);
  await page.check("#recovery input");
  await retry.click();
  await page.waitForSelector("#result svg");
  assert.equal(calls, 6);
  assert.equal(accepted, 2);
  assert.equal(
    await page.locator("#log li", { hasText: "tool.completed" }).count(),
    1,
  );
  console.log(
    "PASS initial and follow-up 503 across restarts, 429 cooldown, uncertain timeout confirmation, one tool",
  );
  await page.click('[data-tab="settings"]');
  await page.fill("#memo-key", "统计口径");
  await page.fill("#memo-body", "约定私文，工单按日统计");
  await page.click("#memo-save");
  await wait("#memory-list", "约定私文");
  await page.click("#memory-list button:first-of-type");
  await page.fill("#memo-body", "约定私文，工单按受理时间汇总");
  await page.click("#memo-save");
  await wait("#recalled", "受理时间");
  await page.selectOption("#files select[aria-label=选择工作区文件]", {
    index: 1,
  });
  await page
    .locator("#files")
    .getByRole("button", { name: "编辑", exact: true })
    .click();
  await page.fill("#files textarea", "已复核的三渠道工单量");
  await page.click("#files button:text-is('保存新版本')");
  await wait("#files [role=status]", "已保存 v2");
  await restart("another");
  assert.equal(await page.locator("#log li").count(), 0);
  await wait("#recalled", "受理时间");
  assert.equal(await page.locator("#files select option").count(), 3);
  await page.selectOption("#files select", { index: 2 });
  await wait("#files .auk-editor-text", "已复核");
  await page.selectOption("#files .auk-editor select", "1");
  await page.click("#files summary");
  assert.ok(
    (await page.locator("#files ins").textContent()).includes("已复核"),
  );
  await page.click('[data-tab="settings"]');
  await page.click("#memory-list button:last-of-type");
  await wait("#memo-status", "已忘记");
  await restart();
  await page.waitForSelector("#result svg");
  assert.ok(await page.locator("#recalled").isHidden());
  assert.equal(calls, 6);
  await page.setViewportSize({ width: 375, height: 760 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS workspace files, Unicode edits, diff, cross-thread recall, corrections and forgetting",
  );
} finally {
  globalThis.fetch = original;
  await browser.close();
  await stop();
  await rm(dir, { recursive: true, force: true });
}
