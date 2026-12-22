import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openBrowserHost } from "./browser-host.mjs";
const server = await openBrowserHost({ app: "test/support/conversation-workspace-browser.mjs" });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
try {
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage({ viewport: { width: 380, height: 830 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(4000);
    try {
      await page.goto(server.url + "/?framework=" + framework);
      const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
      const draft = page.getByRole("textbox", { name: "输入消息" });
      const posts = () => page.evaluate(() => window.scenario.posts);
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      await draft.fill("本周汇总");
      await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      assert.equal((await posts()).length, 0);
      await button(/^会话 B/).click();
      assert.equal(await draft.inputValue(), "");
      await draft.fill("下一轮");
      await page.getByLabel("本轮补充").fill("剔除退款");
      await button("补充本轮").click();
      await page.getByText("本轮已收到").waitFor();
      assert.equal((await posts())[0].text, "剔除退款");
      assert.equal(await draft.inputValue(), "下一轮");
      await button(/^会话 A/).click();
      assert.equal(await draft.inputValue(), "本周汇总");
      await button("批准一次").click();
      await button("批准一次").waitFor({ state: "detached" });
      assert.equal((await posts())[1].sessionId, "another");
      await draft.press("Enter");
      await page.getByText("已受理").waitFor();
      assert.equal(await draft.inputValue(), "");
      assert.equal((await posts()).length, 3);
      await button("查看问题").click();
      await button("问题 A").click();
      await page.locator("article[aria-current=true]").waitFor();
      await button(/查看过程/).click();
      await page.getByText(/读取表格/).waitFor();
      await button("分享此回答").click();
      await page.getByText("已选择的回答").waitFor();
      await page.getByLabel("接收者").fill("recipient");
      await button("确认分享 24 小时").click();
      await page.getByText("share-1").waitFor();
      await button("撤销分享").click();
      await page.getByText("分享已撤销").waitFor();
      await draft.fill("保留我的新问题");
      assert.equal(await button("继续未完成的回答").count(), 0);
      await button("核对交付").click();
      await button("继续未完成的回答").click();
      assert.equal((await posts()).at(-1).resumeRunId, "rA");
      assert.equal((await posts()).at(-1).text, "继续未完成的回答");
      assert.equal(await draft.inputValue(), "保留我的新问题");
      assert.equal(await button("分享此回答").count(), 0);
      assert.ok(await fits());
      await page.getByLabel("会话分组").selectOption("g");
      await button(/^会话 A/).waitFor({ state: "detached" });
      await page.setViewportSize({ width: 1280, height: 850 });
      assert.ok(await fits());
      await page.evaluate(() => window.scenario.deny());
      await page.getByText("访问权限已变更，请重新进入").waitFor();
      assert.equal(await draft.count(), 0);
      assert.equal(await page.locator("article").count(), 0);
      assert.deepEqual(errors, []);
      console.log(
        "PASS",
        framework,
        "workspace navigation, isolated drafts, IME, steer, explicit resume, approvals, questions, sharing, 380/1280px and access revocation",
      );
    } catch (e) {
      console.error(framework, errors, await page.locator("main").innerText());
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
