// No HTTP model access. Exercise the recorded UI in an offline browser context.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { importAgentDesign } from "@shiluyuan/agent-ui-kit/core";
import { dataset, summarize } from "./metrics.mjs";
assert.equal(dataset.rows.length, 28);
assert.deepEqual(summarize(dataset.channels), dataset.totals);
assert.deepEqual(dataset.totals, { spend: 100400, revenue: 309301, orders: 1713, roi: 3.08 });
const recording = JSON.parse(await readFile(new URL("recording.json", import.meta.url)));
assert.equal(recording.turns.length, 2);
for (const t of recording.turns) {
  assert.equal(t.status, "succeeded");
  assert(t.frames.length > 2);
  assert.equal(
    t.events.filter((e) => e.type === "tool.completed" && e.data.status === "succeeded").length,
    2,
  );
  assert(t.frames.every((f) => f.characters <= t.answer.length && f.count <= t.events.length));
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    offline: true,
    locale: "zh-CN",
    acceptDownloads: true,
  });
  const errors = [],
    blocked = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) blocked.push(r.url());
  });
  page.setDefaultTimeout(5000);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const loc = (s) => page.locator(s);
  await page.goto(new URL("./build/Agent-Demo-Workspace.html", import.meta.url).href);
  await loc(".stats").waitFor();
  assert.equal(await loc(".rank").count(), 5);
  assert.equal(await loc(".person").count(), 6);
  await loc(".processhead").click();
  assert.equal(await loc(".step").count(), 2);
  await loc(".processhead").click();
  await loc(".chart").hover();
  assert.match(await loc(".tip").textContent(), /成交额/);
  await loc(".rank").nth(1).click();
  assert.match(await loc(".trend h3").textContent(), /小红书/);
  await click("全部渠道");
  await click("源数据");
  assert.equal(await loc("tbody tr").count(), 28);
  await click("抖音");
  assert.equal(await loc("tbody tr").count(), 7);
  async function download(label) {
    const [file] = await Promise.all([page.waitForEvent("download"), click(label)]);
    return await readFile(await file.path(), "utf8");
  }
  const csv = await download("下载 CSV 明细");
  assert.equal(csv.split("\r\n").length, 29);
  await click("分析报告");
  assert.match(await download("下载 Markdown 周报"), /309301/);
  await click("外观设置");
  await click("深色");
  await click("15 px");
  await click("保留展开");
  const cfg = importAgentDesign(await download("导出配置"));
  assert.equal(cfg.metrics.fontSizeBody, 15);
  assert.equal(cfg.behavior.collapseOnComplete, false);
  await click("恢复默认");
  await click("关闭");
  await click("播放");
  await loc(".turn:nth-of-type(3)[data-status=running]").waitFor();
  await loc(".turn:nth-of-type(3)[data-status=succeeded]").waitFor({ timeout: 24000 });
  assert.equal(await loc(".answer").count(), 2);
  for (const [width, height] of [
    [1440, 900],
    [1280, 780],
    [1024, 760],
    [390, 844],
    [360, 740],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(430);
    if (width <= 850) {
      if (!(await loc(".panel").count())) await click("打开工作台");
    }
    assert(
      await page.evaluate(() =>
        [...document.querySelectorAll(".sheet,.scroll,.app,.composer")].every(
          (x) => x.scrollWidth <= x.clientWidth + 1,
        ),
      ),
      "Overflow at " + width,
    );
    if (width <= 850) await click("关闭工作台");
  }
  await click("重新回放");
  await loc(".turn[data-status=running]").waitFor();
  await click("停止生成");
  await loc(".welcome").waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(blocked, []);
  console.log(
    "PASS totals, 2 recorded turns, tool disclosure, chart, 28/7 rows, CSV, Markdown, design JSON, replay/cancel, 5 widths, no remote requests",
  );
} finally {
  await browser.close();
}
