import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { demo } from "../examples/workbench/serve.mjs";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
try {
  const { server, url } = await demo();
  try {
    for (const framework of ["react", "vue"]) {
      const page = await browser.newPage({
        viewport: { width: 1000, height: 780 },
      });
      page.setDefaultTimeout(3000);
      const errors = [];
      page.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(framework, e.message.slice(0, 270));
      });
      await page.goto(url + "?framework=" + framework);
      const step = async (n) => {
        await page.locator("#stage").fill(String(n));
        await page.evaluate(
          () =>
            new Promise((ok) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => ok(true)),
              ),
            ),
        );
      };
      const text = () => page.locator("#app").innerText();
      const group = page.getByRole("button", { name: /执行过程/ });
      const sql = page.getByRole("button", { name: /核心 SQL/ });
      const check = async (locator, open) =>
        assert.equal(await locator.getAttribute("aria-expanded"), String(open));
      const style = async (selector) =>
        page
          .locator(selector)
          .first()
          .evaluate((x) => {
            const s = getComputedStyle(x);
            return [
              s.fontSize,
              s.lineHeight,
              s.minHeight,
              s.paddingLeft,
              s.paddingTop,
              s.marginTop,
            ];
          });
      await sql.waitFor();
      await step(0);
      assert.match(await text(), /正在准备回复/);
      await step(1);
      assert.match(await text(), /思考中…/);
      assert.equal(await group.count(), 0);
      assert.equal((await style(".auk-trace-detail"))[3], "22px");
      await step(2);
      const summary = page.getByRole("button", { name: /思考了 1 秒/ });
      await check(summary, false);
      assert.equal(await group.count(), 0);
      await step(3);
      await check(group, true);
      assert.match(await text(), /执行中/);
      assert.deepEqual((await style(".auk-trace-trigger")).slice(0, 3), [
        "12.2px",
        "18.91px",
        "28px",
      ]);
      await step(4);
      await check(group, true);
      assert.match(await text(), /1 项异常/);
      await step(5);
      await check(group, true);
      assert.match(await text(), /30%/);
      await step(6);
      await check(group, false);
      await check(sql, true);
      assert.match(await text(), /2 次调用[\s\S]*总耗时 8.1 秒[\s\S]*1 项异常/);
      assert.deepEqual((await style(".auk-message p")).slice(0, 2), [
        "14px",
        "21.7px",
      ]);
      assert.equal((await style(".auk-message p"))[5], "6px");
      assert.equal((await style(".auk-message h2"))[0], "16px");
      assert.equal((await style(".auk-message h3"))[0], "14px");
      const td = await style(".auk-message td");
      assert.deepEqual([td[0], td[1], td[4]], ["13px", "19px", "6px"]);
      await group.click();
      await summary.click();
      await page.getByRole("button", { name: /run_sql/ }).click();
      assert.match(await text(), /2.6 秒/);
      assert.match(await text(), /返回 2 行/);
      assert.doesNotMatch(await text(), /fixture-only/);
      assert.equal(await page.locator(".auk-sql-line").count(), 4);
      await page.getByRole("button", { name: "查看结果" }).click();
      assert.match(await page.locator("#notice").innerText(), /36 件/);
      await page.getByRole("button", { name: "前往查询台" }).click();
      assert.match(await page.locator("#notice").innerText(), /q1/);
      await sql.click();
      await check(sql, false);
      await sql.click();
      await page.setViewportSize({ width: 320, height: 770 });
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        320,
      );
      await step(5);
      await step(6);
      await check(group, true);
      await page.selectOption("#events", "chat");
      await group.waitFor({ state: "detached" });
      assert.match(await text(), /30%/);
      assert.equal(await sql.count(), 0);
      await page.selectOption("#events", "assistant");
      await group.waitFor();
      await page.selectOption("#events", "all");
      await sql.waitFor();
      assert.deepEqual(errors, []);
      console.log(framework, "workbench OK");
      await page.close();
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
} finally {
  await browser.close();
}
