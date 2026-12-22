import assert from "node:assert/strict";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { openBrowserHost } from "./browser-host.mjs";
const { TURN_VIDEO } = process.env;
const desktop = { width: 1280, height: 800 };
if (TURN_VIDEO) await mkdir(TURN_VIDEO, { recursive: true });
const server = await openBrowserHost({ app: "test/support/turn-display-browser.mjs" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
});
try {
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage(
      TURN_VIDEO
        ? { viewport: desktop, recordVideo: { dir: TURN_VIDEO, size: desktop } }
        : { viewport: { width: 380, height: 830 } },
    );
    async function pause(item) {
      if (!TURN_VIDEO) return;
      if (item) await item.scrollIntoViewIfNeeded();
      await page.waitForTimeout(720);
    }
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(4000);
    try {
      await page.goto(server.url + "/?framework=" + framework);
      const button = (name, within = page) =>
        within.getByRole("button", { name, exact: typeof name === "string" });
      const visible = (txt) => page.getByText(txt, { exact: true }).first().waitFor();
      const fits = async () =>
        assert.ok(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              [
                ...document.querySelectorAll(
                  ".session-screen > main, .auk-cws-history, .auk-cws-panes",
                ),
              ].every((el) => el.scrollWidth <= el.clientWidth + 1),
          ),
          "viewport overflow",
        );
      const prefs = page.locator(".auk-cws-prefs");
      const result = page.locator(".auk-cws-result");
      const pane = (name) => button(name, result).click();
      await visible("1 / 2");
      await visible("检查数据口径 · 完成");
      await pause();
      await button("细").click();
      await visible("已核对 2 个区域");
      await pause();
      await button(/读取报表/).click();
      await visible("筛选本月");
      await pause();
      await page.evaluate(() => window.scenario.finish());
      await visible("两区共处理 199 份工单。");
      await visible("2s");
      assert.deepEqual(await page.evaluate(() => window.scenario.cursors), [0, 6]);
      await pause();
      assert.doesNotMatch(await page.locator("body").textContent(), /private-/);
      await button("粗").click();
      await visible("最长单次 2 秒");
      await pause();
      assert.equal(await page.locator(".auk-trace").count(), 0);
      await button("中").click();
      await pause();
      await visible("2s");
      await fits();

      await prefs.locator("summary").click();
      await button("思考摘要").click();
      assert.equal(await page.locator('[data-part="reasoning"]').count(), 0);
      await button("思考摘要").click();
      await page.locator('[data-part="reasoning"]').waitFor();
      await button("工具耗时").click();
      await pause();
      assert.equal(await page.locator(".auk-trace-time").count(), 0);
      await button("导出配置").click();
      const json = prefs.getByLabel("界面配置 JSON");
      const saved = JSON.parse(await json.inputValue());
      assert.equal(saved.behavior.showDuration, false);
      await pause();
      assert.doesNotMatch(JSON.stringify(saved), /报表|工单|private-/);
      await json.fill('{"version":0}');
      await button("应用配置").click();
      await prefs.getByRole("alert").waitFor();
      await pause();
      saved.metrics.fontSizeBody = 16;
      await json.fill(JSON.stringify(saved));
      await button("应用配置").click();
      assert.equal(
        await page.locator(".auk-cws-turn > p").evaluate((el) => getComputedStyle(el).fontSize),
        "16px",
      );
      await fits();
      await prefs.locator("summary").click();

      await button("工单.json · v7").click();
      await pause(result.locator("pre").first());
      await result.getByText(/<img/).first().waitFor();
      assert.equal(await result.locator("img").count(), 0);
      await fits();
      await pane("图表");
      await result.locator("svg").first().waitFor();
      await pause(result.locator("svg").first());
      await result.getByLabel("图表类型").selectOption({ label: "折线图" });
      await pause(result.locator("svg").first());
      await fits();
      await pane("数据明细");
      await pause(result.locator("table"));
      await result.getByLabel("筛选当前表").fill("华北");
      assert.match(await result.locator("table").textContent(), /128/);
      assert.doesNotMatch(await result.locator("table").textContent(), /华南/);
      await pause(result.locator("table"));
      await fits();
      await pane("SQL 查询台");
      assert.ok(await button("运行查询", result).isDisabled());
      await pause(button("运行查询", result));
      await fits();
      await pane("参考依据");
      await result.locator("summary").filter({ hasText: "月报" }).click();
      await visible("含已解决工单");
      await pause(page.getByText("含已解决工单", { exact: true }));
      await pane("代码审阅");
      await result.locator(".dw-add").filter({ hasText: "COUNT(*)" }).waitFor();
      await pause(result.locator(".dw-diff"));
      await fits();
      await pane("编辑副本");
      await pane("编辑");
      const draft = result.getByLabel("编辑正文");
      await draft.evaluate((el) => {
        const start = el.value.indexOf("华北");
        el.setSelectionRange(start, start + 2);
      });
      await result.getByRole("textbox", { name: "替换选区" }).fill("华东");
      await pause();
      await pane("替换选区");
      assert.match(await draft.inputValue(), /华东/);
      await pane("原文");
      assert.doesNotMatch(await result.locator(".auk-cws-panes > pre").textContent(), /华东/);
      await pane("编辑副本");
      assert.match(await draft.inputValue(), /华东/);
      await pane("保存新版本");
      await visible("已保存 v2");
      await pause();
      await prefs.locator("summary").click();
      await button("文件预览", prefs).click();
      assert.equal(await button("原文", result).count(), 0);
      assert.equal(await button("编辑副本", result).count(), 0);
      await button("恢复默认").click();
      await pane("编辑副本");
      await prefs.locator("summary").click();
      await result.getByLabel("查看版本").selectOption("1");
      await result.getByText("对比最新版").click();
      await result.locator("ins").filter({ hasText: "东" }).waitFor();
      await pause(result.locator("ins"));
      await fits();
      await page.setViewportSize(desktop);
      await button("工单.json · v8").click();
      await result.locator(".dw-add").filter({ hasText: "140" }).waitFor();
      await pause(result.locator(".dw-diff"));
      assert.match(
        await result.getByLabel("变更文件").locator("option:checked").textContent(),
        /v7 → v8/,
      );
      await fits();
      await page.evaluate(() => window.scenario.deny());
      await result.waitFor({ state: "detached" });
      assert.doesNotMatch(await page.locator("body").textContent(), /华北|华东|工单|报表/);
      assert.deepEqual(errors, []);
      console.log(
        "PASS " +
          framework +
          " live public process, disclosure, duration, preferences, data/SQL/chart/citation/diff, local revisions, " +
          (TURN_VIDEO ? "1280px" : "380/1280px") +
          " and revocation",
      );
    } catch (e) {
      console.error(framework, errors, (await page.locator("body").innerText()).slice(0, 650));
      throw e;
    } finally {
      const video = page.video();
      await page.close();
      if (video && TURN_VIDEO) {
        await video.saveAs(join(TURN_VIDEO, framework + ".webm"));
        await video.delete();
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}
