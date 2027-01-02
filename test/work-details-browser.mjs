import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";

const bundle = await build({
  entryPoints: ["test/work-details-app.jsx"], outdir: "test-dist", write: false, bundle: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
const asset = ext => bundle.outputFiles.find(file => file.path.endsWith(ext)).text;
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
const browser = await chromium.launch({
  executablePath, args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage({ viewport: { width: 430, height: 800 } });
    const errors = [];
    page.setDefaultTimeout(4000);
    page.on("pageerror", e => errors.push(e.message));
    await page.route("https://work.test/**", route => route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><style>body{margin:16px; background:Canvas; color:CanvasText; font-family:system-ui; color-scheme: light dark}</style><form><main></main></form>',
    }));
    await page.goto("https://work.test/?" + framework);
    await page.addStyleTag({ content: asset(".css") });
    await page.addScriptTag({ content: asset(".js") });
    const button = name => page.getByRole("button", { name });
    const fits = async () => assert.deepEqual(await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll(".auk-work, .auk-work *")]
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className)), []);
    await button(/^任务来源/).press("Enter");
    await button(/^上次确认/).press("Space");
    await page.getByText(/按渠道分组/).waitFor();
    await button(/^查看原文 上次/).press("Enter");
    assert.equal(await button(/^查看原文/).count(), 1);
    await button(/^按渠道汇总/).press("Space");
    await page.getByText(/缺少渠道信息/).waitFor();
    await page.getByText(/<i>12/).waitFor();
    assert.equal(await page.locator("i").count(), 0);
    await fits();
    await page.setViewportSize({ width: 320, height: 700 });
    await page.emulateMedia({ colorScheme: "dark" });
    await fits();
    await button(/^依赖图$/).press("Enter");
    assert.equal(await page.locator(".auk-diagram path").count(), 2);
    assert.equal(await page.locator(".auk-diagram-row button[data-downstream=true]").count(),1);
    await page.getByText("后续依赖 · 1").waitFor();
    await button(/^时间线$/).press("Enter");
    await page.getByText("开始时间（UTC） · 2/3 步有记录").waitFor();
    assert.equal(await page.locator(".auk-time-track time").count(),2);
    await page.getByText("缺少渠道信息").waitFor();
    await fits();
    await button(/^依赖图$/).press("Enter");
    assert.equal(await page.locator(".auk-diagram-row button[aria-pressed=true]").innerText().then(s=>s.includes("按渠道汇总")), true);
    await page.locator(".auk-diagram-row button").last().press("Space");
    await page.locator(".auk-diagram p").filter({hasText:"小川"}).waitFor();
    await page.getByText("等待「按渠道汇总」完成").waitFor();
    await fits();
    await button(/^步骤列表$/).press("Enter");
    await button(/^重试 按渠道/).press("Enter");
    await page.getByText("正在重试").waitFor();
    await page.getByText("小川 · 第 2 次").waitFor();
    assert.equal(await button(/^重试 按渠道/).count(), 0);
    assert.equal(await page.getByText(/缺少渠道信息|<i>12/).count(), 0);
    await button(/^移除 上次/).press("Space");
    assert.equal(await page.getByText(/按渠道分组/).count(), 0);
    await button(/^订单明细/).click();
    await page.evaluate(() => window.addLong());
    await page.getByText(/已完成 1\/4/).waitFor();
    await fits();
    await button(/^依赖图$/).press("Enter");
    await page.getByText("跨层依赖 1").waitFor();
    await page.locator(".auk-diagram-row button").last().press("Space");
    await page.locator(".auk-diagram-row button[data-upstream=true]").filter({hasText:"小满"}).waitFor();
    await page.locator(".auk-diagram p").filter({hasText:"读取订单明细"}).filter({hasText:"复核渠道合计"}).waitFor();
    assert.equal(await page.locator(".auk-diagram path").count(), 3);
    // Chromium counts the clipped line-clamp ellipsis in a long title's
    // scrollWidth. Check its clipping and the actual container separately.
    const last = page.locator(".auk-diagram-row button").last();
    assert.equal(await last.locator("strong").evaluate(el => getComputedStyle(el).overflowX), "hidden");
    assert.equal(await last.getAttribute("aria-label").then(label => label.includes("x".repeat(620))), true);
    assert.equal(await page.locator(".auk-diagram").evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await button(/^步骤列表$/).press("Enter");
    await button(/^执行步骤/).press("Enter");
    assert.equal(await page.getByText("正在重试").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.calls),
      [["open", "message:1"], ["retry", "2"], ["remove", "message:1"]]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS", framework, "work details, dependency graph, disclosures, callbacks and 320px layout");
  }
} finally {
  await browser.close();
}
