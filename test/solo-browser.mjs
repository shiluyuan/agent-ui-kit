import { serveSolo } from "../examples/solo/server.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
const live = process.argv.includes("--live");
async function getKey() {
  if (process.env.ARK_MODEL_API_KEY) return process.env.ARK_MODEL_API_KEY;
  if (process.stdin.isTTY)
    throw Error(
      "Pass credentials through a protected pipe or ARK_MODEL_API_KEY",
    );
  const lines = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of lines) if (line.trim()) return line.trim();
  } finally {
    lines.close();
  }
  throw Error("Missing API key");
}
const { server, url } = await serveSolo({
  key: live ? await getKey() : undefined,
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
const record = process.env.SOLO_VIDEO;
const viewport = { width: 1200, height: 760 };
const ctx = await browser.newContext({
  viewport,
  ...(record ? { recordVideo: { dir: resolve(record), size: viewport } } : {}),
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(live ? 72000 : 6000);
const q = (s) => page.locator(s);
const pause = (ms) => (record ? page.waitForTimeout(ms) : Promise.resolve());
async function until(selector) {
  const result = await Promise.race([
    q(selector)
      .waitFor()
      .then(() => true),
    page
      .locator("#status")
      .filter({ hasText: /^OpenCode HTTP|操作未完成/ })
      .waitFor()
      .then(() => false),
  ]);
  if (!result) throw Error(await q("#status").innerText());
}
try {
  if (!live) {
    const second = await serveSolo();
    try {
      const a = await ctx.newPage(),
        b = await ctx.newPage();
      a.setDefaultTimeout(5000);
      b.setDefaultTimeout(5000);
      await a.goto(second.url);
      await a.locator("#start").click();
      await a.locator("input[type=date]").waitFor();
      await b.goto(second.url);
      const date = b.locator("input[type=date]");
      await date.fill("2026-06-04");
      const status = await a.evaluate(
        async () =>
          (
            await fetch("/state", {
              method: "POST",
              headers: {
                "X-Demo-Token":
                  document.querySelector('meta[name="demo"]').content,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                version: 1,
                value: { date: "2026-06-03" },
              }),
            })
          ).status,
      );
      assert.equal(status, 200);
      await b.locator("button[type=submit]").click();
      await b
        .locator("#status")
        .filter({ hasText: /已保留/ })
        .waitFor();
      assert.equal(await date.inputValue(), "2026-06-04");
      await b.getByRole("button", { name: "取消", exact: true }).click();
      await b
        .locator("#status")
        .filter({ hasText: /已取消/ })
        .waitFor();
      await a.reload();
      await a
        .locator("#status")
        .filter({ hasText: /已取消/ })
        .waitFor();
      assert.equal(await a.locator("#result svg").count(), 0);
      await a.close();
      await b.close();
      console.log(
        "PASS concurrent state conflict → draft retained → cancel → reload",
      );
    } finally {
      second.server.close();
    }
  }
  await page.goto(url);
  await page.waitForFunction(() => !document.getElementById("start").disabled);
  assert.equal(
    (await fetch(url + "/start", { method: "POST", body: "{}" })).status,
    403,
  );
  await pause(700);
  await q('[data-tab="settings"]').click();
  if (!live) {
    await q("#enabled").uncheck();
    await q("#policy")
      .filter({ hasText: /请启用/ })
      .waitFor();
    assert.equal(await q("#start").isDisabled(), true);
    const denied = await page.evaluate(async () => {
      const post = (op, body) =>
        fetch("/" + op, {
          method: "POST",
          headers: {
            "X-Demo-Token": document.querySelector('meta[name="demo"]').content,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
      const v = await (await post("view", {})).json();
      const status = (await post("start", { revision: v.catalog.revision }))
        .status;
      const after = await (await post("view", {})).json();
      return [status, after.started, after.events.length];
    });
    assert.deepEqual(denied, [400, false, 0]);
    await q("#enabled").check();
    console.log("PASS disabled tool rejects direct POST before invocation");
  }
  await q("#presentation").selectOption("both");
  await q("#remember").click();
  await q("#feedback").filter({ hasText: "已更新" }).waitFor();
  await pause(950);
  await q('[data-tab="events"]').click();
  await q("#start").click();
  await until("input[type=date]");
  assert.match(await q("#trace").innerText(), /等待操作/);
  await pause(900);
  await q("#recover").click();
  await until("input[type=date]");
  await q("input[type=date]").fill("2026-06-18");
  await pause(800);
  await q("button[type=submit]").click();
  await until("#result svg");
  assert.match(await q("#answer").innerText(), /2026-06-18 共受理 42 件工单/);
  assert.equal(await q("tbody tr").count(), 3);
  const count = await q("#log li").count();
  await pause(800);
  await q('[data-tab="usage"]').click();
  if (live) assert.equal(await q("#usage pre").count(), 2);
  console.log(
    "usage",
    await q("#usage pre").evaluateAll((nodes) =>
      nodes.map((n) => JSON.parse(n.textContent).counts),
    ),
  );
  const exporting = page.waitForEvent("download");
  await q("#export").click();
  const report = JSON.parse(
    await readFile(await (await exporting).path(), "utf8"),
  );
  assert.equal(report.tools.succeeded, 1);
  assert.equal(report.timings.modelMs.length, live ? 2 : 0);
  assert.ok(report.timings.userWaitMs > 0 && report.timings.toolMs !== null);
  assert.doesNotMatch(
    JSON.stringify(report),
    /2026-|select_period|question|agentId|sessionId|prompt|toolCallId|messageId|工单/,
  );
  console.log("PASS sanitized report", JSON.stringify(report.timings));
  await pause(1200);
  const button = (name, p = page) =>
    p.getByRole("button", { name, exact: true });
  const editor = q("#answer textarea");
  const original = await q(".auk-editor-text").textContent();
  await button("编辑").click();
  await editor.evaluate((node) => {
    const pos = node.value.indexOf("工单");
    node.setSelectionRange(pos, pos + 2);
  });
  await pause(600);
  await q(".auk-editor-replace input").fill("客户工单");
  await pause(550);
  await button("替换选区").click();
  assert.equal(await editor.inputValue(), original.replace("工单", "客户工单"));
  assert.ok(await q("#sync").isDisabled());
  await pause(700);
  await button("保存新版本").click();
  await q("#answer [role=status]").filter({ hasText: "已保存 v2" }).waitFor();
  await pause(700);
  await page.reload();
  await until("#result svg");
  assert.match(await q(".auk-editor-text").innerText(), /客户工单/);
  await q("#answer select").selectOption("1");
  await pause(650);
  await button("恢复为新版本").click();
  await q("#answer [role=status]").filter({ hasText: "已保存 v3" }).waitFor();
  assert.equal(await q(".auk-editor-text").textContent(), original);
  assert.equal(await q("#log li").count(), count);
  console.log("PASS selected text → v2 → reload → restore v1 as v3");
  if (!live) {
    const other = await ctx.newPage();
    other.setDefaultTimeout(6000);
    await other.goto(url);
    await button("编辑", other).click();
    const draft = other.locator("#answer textarea");
    await draft.fill("保留的草稿");
    await button("编辑").click();
    await page.route("**/revise", (route) => route.abort(), { times: 1 });
    await editor.fill("网络中断也能保留");
    await button("保存新版本").click();
    await q("#answer [role=status]").filter({ hasText: "保存失败" }).waitFor();
    assert.equal(await editor.inputValue(), "网络中断也能保留");
    await editor.fill("<img src=x onerror=alert(1)>新版");
    await button("保存新版本").click();
    await q("#answer [role=status]").filter({ hasText: "已保存 v4" }).waitFor();
    assert.equal(await q("#answer img").count(), 0);
    await button("保存新版本", other).click();
    await other
      .locator("#answer [role=status]")
      .filter({ hasText: "草稿已保留" })
      .waitFor();
    assert.equal(await draft.inputValue(), "保留的草稿");
    assert.equal(await button("保存新版本", other).isDisabled(), true);
    assert.equal(await other.locator("#answer img").count(), 0);
    await button("以新版为基准继续编辑", other).click();
    await draft.fill("核对后保留的草稿");
    await button("保存新版本", other).click();
    await other
      .locator("#answer [role=status]")
      .filter({ hasText: "已保存 v5" })
      .waitFor();
    await other.close();
    await page.reload();
    await q(".auk-editor-text")
      .filter({ hasText: "核对后保留的草稿" })
      .waitFor();
    await q('[data-tab="settings"]').click();
    await q("#presentation").selectOption("table");
    await q("#remember").click();
    await q("#result svg").waitFor({ state: "detached" });
    await page.reload();
    await q("#result tbody").waitFor();
    assert.equal(await q("#result svg").count(), 0);
    await q('[data-tab="settings"]').click();
    assert.equal(await q("#enabled").isDisabled(), true);
    await q("#forget").click();
    await until("#result svg");
    console.log(
      "PASS two-tab conflict → keep draft → explicit rebase → v5, markup safe, preference reset",
    );
  }
  await pause(700);
  await q('[data-tab="settings"]').click();
  await q("#memo-key").fill("统计口径");
  await q("#memo-body").fill("本报告按受理日期汇总工单，按渠道核对。");
  await q("#memo-save").click();
  await q("#recalled").filter({ hasText: "受理日期" }).waitFor();
  await pause(1100);
  await q("#files select[aria-label=选择工作区文件]").selectOption({
    index: 1,
  });
  await q("#files .auk-editor-text").filter({ hasText: "邮件,24" }).waitFor();
  await pause(900);
  await q("#files button:text-is('编辑')").click();
  await q("#files textarea").fill(
    "渠道,受理工单量\n在线,7\n电话,11\n邮件,24\n合计,42",
  );
  await pause(700);
  await q("#files button:text-is('保存新版本')").click();
  await q("#files [role=status]").filter({ hasText: "已保存 v2" }).waitFor();
  await q("#files .auk-editor select").selectOption("1");
  await q("#files summary").click();
  assert.match(await q("#files ins").textContent(), /合计,42/);
  await pause(1200);
  await q("#files select[aria-label=选择工作区文件]").selectOption("");
  await q('[data-tab="events"]').click();
  await q("#replay").click();
  await page.waitForFunction(() => !document.getElementById("replay").disabled);
  assert.equal(await q("#log li").count(), count);
  await page.reload();
  await until("#result svg");
  assert.equal(await q("#log li").count(), count);
  assert.equal(await q("form").count(), 0);
  await page.setViewportSize({ width: 375, height: 740 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.setViewportSize(viewport);
  await pause(1000);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    live ? "OpenCode Go DeepSeek Flash" : "local fixture",
    "tool → reload → date → continuation → 42 → replay → mobile",
    count,
  );
} finally {
  await ctx.close();
  await browser.close();
  server.close();
}
