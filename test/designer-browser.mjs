import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { serve } from "../examples/designer/serve.mjs";
import { importAgentDesign } from "@shiluyuan/agent-ui-kit/core";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
try {
  const { server, url } = await serve();
  try {
    for (const framework of ["react", "vue"]) {
      const page = await browser.newPage({
        viewport: { width: 1023, height: 280 },
      });
      page.setDefaultTimeout(4000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (e) => {
        if (e.type() === "error") errors.push(e.text());
      });
      const app = page.locator("#render"),
        group = app.locator('[data-part="group"] > button');
      const ready = () =>
        page.evaluate(
          () =>
            new Promise((ok) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => ok(true)),
              ),
            ),
        );
      const expanded = async (locator, v) => {
        await ready();
        assert.equal(await locator.getAttribute("aria-expanded"), String(v));
      };
      const text = async () => {
        await ready();
        return app.innerText();
      };
      const click = async (selector) => {
        await page.locator(selector).click();
        await ready();
      };
      await page.goto(url + "/?view=answer&framework=" + framework);
      await expanded(group, true);
      const items = await app
        .locator(
          ".auk-trace-trigger,.auk-trace-notice,.auk-trace-detail,.auk-trace-note",
        )
        .evaluateAll((rows) =>
          rows.map((x) => {
            const b = x.getBoundingClientRect();
            return [b.x, b.y + b.height / 2];
          }),
        );
      const expected = [25, 54, 83, 108, 135, 161, 189, 214, 240, 268];
      assert.equal(items.length, expected.length);
      items.forEach(([x, y], i) => {
        assert.equal(x, 19);
        assert(Math.abs(y - expected[i]) <= 2, JSON.stringify(items));
      });
      assert.equal(
        await app
          .locator(".auk-trace-detail")
          .evaluate((e) => getComputedStyle(e).paddingInlineStart),
        "22px",
      );
      assert.deepEqual(await app.locator(".auk-trace-time").allTextContents(), [
        "1.3s",
        "2.6s",
      ]);
      assert.equal(await app.locator(".auk-trace-state svg").count(), 2);
      assert.match(await text(), /总耗时 41.9 秒/);
      await page.setViewportSize({ width: 1360, height: 824 });
      await page.goto(url + "/?framework=" + framework);
      await click("#finish");
      await expanded(group, false);
      await group.click();
      await expanded(group, true);
      await app.getByRole("button", { name: /kb3_find_knowledge/ }).click();
      assert.match(await text(), /命中 3 张相关卡片/);
      await page.locator("#stage").fill("0");
      assert.match(await text(), /正在准备回复/);
      await page.locator("#stage").fill("1");
      assert.match(await text(), /思考中/);
      assert.equal(await group.count(), 0);
      await page.locator("#stage").fill("2");
      await expanded(group, true);
      assert.doesNotMatch(await text(), /Current space/);
      await page.locator("#stage").fill("6");
      await expanded(group, true);
      await page.locator("#stage").fill("7");
      await expanded(group, false);
      await page.selectOption("#scene", "error");
      await click("#finish");
      assert.match(await text(), /1 项异常/);
      await page.selectOption("#scene", "simple");
      await ready();
      assert.equal(await group.count(), 0);
      await page.selectOption("#scene", "sql");
      await app.locator(".auk-sql").waitFor();
      await app.getByText("查看结果").click();
      assert.match(await page.locator("dialog").innerText(), /36 件/);
      await page.keyboard.press("Escape");
      await app.getByText("前往查询台").click();
      assert.match(await page.locator("dialog").innerText(), /SELECT category/);
      await page.keyboard.press("Escape");
      const size = page.locator(
        'input[type=number][data-field="fontSizeBody"]',
      );
      await size.fill("15");
      await size.press("Enter");
      await size.blur();
      await ready();
      assert.equal(
        await app
          .locator(".auk-message p")
          .first()
          .evaluate((e) => getComputedStyle(e).fontSize),
        "15px",
      );
      await click('[data-page="behavior"]');
      await click('[data-field="collapseOnComplete"]');
      await expanded(group, true);
      await click('[data-field="showDetails"]');
      assert.equal(
        await app.getByRole("button", { name: /execute_sql/ }).count(),
        0,
      );
      await click('[data-page="events"]');
      for (const [set, count] of [
        ["assistant", 20],
        ["workbench", 30],
        ["all", 32],
        ["chat", 10],
      ]) {
        await click('[data-set="' + set + '"]');
        assert.equal(await page.locator("#names input:checked").count(), count);
      }
      assert.equal(await group.count(), 0);
      assert.equal(await app.locator(".auk-sql").count(), 0);
      await page.fill("#filter", "tool.completed");
      await click('#names input[value="tool.completed"]');
      assert.equal(await page.locator("#count").innerText(), "11");
      await click('[data-page="colors"]');
      await page
        .locator('input[type="color"]')
        .first()
        .evaluate((el) => {
          el.value = "#122334";
          el.dispatchEvent(new Event("input"));
        });
      await ready();
      assert.equal(
        await app.locator(".auk").evaluate((el) => getComputedStyle(el).color),
        "rgb(18, 35, 52)",
      );
      const pending = page.waitForEvent("download");
      await click("#export");
      const file = await (await pending).path();
      const design = importAgentDesign(await readFile(file, "utf8"));
      assert.equal(design.events.length, 11);
      assert.equal(design.metrics.fontSizeBody, 15);
      await page.reload();
      assert.equal(await page.locator("#count").textContent(), "11");
      await click("#reset");
      assert.equal(await page.locator("#count").textContent(), "30");
      await page.setInputFiles("#file", file);
      await page.getByText("已导入配置").waitFor();
      await page.setInputFiles("#file", {
        name: "bad.json",
        mimeType: "application/json",
        buffer: Buffer.from('{"version":9}'),
      });
      await page.getByText(/配置无效/).waitFor();
      assert.equal(await page.locator("#count").textContent(), "11");
      await click("#reset");
      await click("#width");
      await ready();
      assert.equal(
        await page.locator("#sample").evaluate((el) => el.offsetWidth),
        320,
      );
      for (const scene of ["knowledge", "sql", "error"]) {
        await page.selectOption("#scene", scene);
        await ready();
        assert.equal(
          await page.locator("#sample").evaluate((el) => el.scrollWidth),
          320,
        );
      }
      await page.setViewportSize({ width: 320, height: 800 });
      for (const tab of ["events", "behavior", "type", "colors"]) {
        await click('[data-page="' + tab + '"]');
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          320,
        );
      }
      assert.deepEqual(errors, []);
      console.log(
        framework,
        "designer OK, 10 visual anchors",
        items.map((i) => Math.round(i[1])).join(","),
      );
      await page.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
} finally {
  await browser.close();
}
