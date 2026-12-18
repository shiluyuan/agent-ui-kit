import { serveSolo } from "../examples/solo/server.mjs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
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
  await pause(1200);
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
