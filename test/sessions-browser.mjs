// Opt-in real model smoke: pass --configured and supply the private engine
// settings accepted by examples/workspace/sessions/server.mjs. Synthetic data only.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
const versions = process.argv.includes("--versions");
const live = process.argv.includes("--configured");
const { CHROMIUM_PATH, SESSION_PROOF, SESSION_VIDEO } = process.env;
const browser = await chromium.launch({
  executablePath: CHROMIUM_PATH || "/usr/bin/chromium",
});
if (SESSION_PROOF) await mkdir(SESSION_PROOF, { recursive: true });
try {
  for (const framework of ["react", "vue"]) {
    const server = spawn(
      process.execPath,
      [
        resolve(import.meta.dirname, "../examples/workspace/sessions/server.mjs"),
        ...(live ? ["--configured"] : []),
      ],
      {
        env: {
          ...process.env,
          AGENT_FRAMEWORK: framework,
          SESSION_CONTEXT: versions ? "1" : "0",
          SESSION_MEMORY: versions ? "1" : "0",
          PORT: "0",
          HOST_DB: "",
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    const done = once(server, "exit");
    const errors = [];
    let page;
    try {
      const [line] = await Promise.race([
        once(server.stdout, "data", { signal: AbortSignal.timeout(20000) }),
        done.then(() => [Buffer.from("")]),
      ]);
      const url = String(line).trim();
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        ...(SESSION_VIDEO
          ? { recordVideo: { dir: SESSION_VIDEO, size: { width: 1280, height: 800 } } }
          : {}),
      });
      const stats = {};
      let submits = 0,
        t0 = 0;
      const time = () => Math.round(performance.now() - t0);
      page.on("request", (r) => {
        if (r.url().endsWith("/submitTurn")) submits++;
      });
      page.on("response", (r) => {
        if (r.url().endsWith("/submitTurn") && !stats.accepted) stats.accepted = time();
      });
      const pause = async () => {
        if (SESSION_VIDEO) await page.waitForTimeout(640);
      };
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("response", (r) => {
        if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
      });
      const button = (name) => page.getByRole("button", { name, exact: true });
      const text = page.getByRole("textbox", { name: "输入消息", exact: true });
      const shot = async (name) => {
        if (SESSION_PROOF)
          await page.screenshot({
            path: join(SESSION_PROOF, framework + "-" + name + ".png"),
          });
      };
      const a = framework === "vue" ? 65 : 48,
        b = framework === "vue" ? 24 : 34;
      const q = live ? "计算 " + a + " + " + b + "，只输出计算结果。" : "核对本周处理的工单";
      await page.goto(url);
      if (versions) {
        await button("个人记忆").click();
        await page.getByLabel("记忆名称").fill("工单");
        await page.getByLabel("记忆内容").fill("优先处理未分配的工单");
        await button("保存记忆").click();
        const note = page.getByLabel("修改 工单");
        assert.equal(await note.inputValue(), "优先处理未分配的工单");
        await note.fill("只处理本人负责的工单");
        await button("更新").click();
        await page.locator('section[aria-label="个人记忆"][aria-busy=false]').waitFor();
        await button("收起记忆").click();
        await button("个人记忆").click();
        assert.equal(await note.inputValue(), "只处理本人负责的工单");
        await shot("memory");
        await pause();
        await page.locator(".auk-cws-notes summary").click();
        await button("确认删除 工单").click();
        await note.waitFor({ state: "detached" });
        await button("收起记忆").click();
        await button("本次不用个人记忆").click();
        await button("本次已停用个人记忆").waitFor();
      }
      await text.fill(q);
      await pause();
      t0 = performance.now();
      await button("发送").click();
      const row = page.locator("article.auk-cws-turn");
      if (versions) {
        const waitDone = async () =>
          row
            .first()
            .locator('[data-state="succeeded"]')
            .waitFor({ timeout: live ? 115000 : 12000 });
        await waitDone();
        assert.equal(
          (await row.first().locator("p").innerText()).trim(),
          live ? String(a + b) : q,
        );
        const original = await row.first().getAttribute("data-question");
        await text.fill("原会话的草稿仍在这里");
        await pause();
        const originalText = await row.first().locator("p").innerText();
        const next = page.waitForResponse((r) => r.url().endsWith("/submitTurn"));
        await button("重新生成").click();
        const receipt = await (await next).json();
        assert.equal(receipt.state, "accepted");
        assert.equal(receipt.questionId, original);
        await page.waitForFunction(
          (id) =>
            document.querySelector("article.auk-cws-turn")?.getAttribute("data-question") ===
              id &&
            Boolean(document.querySelector("article.auk-cws-turn button:not([disabled])")),
          original,
        );
        await page
          .locator("article.auk-cws-turn")
          .getByRole("button", { name: "重新生成", exact: true })
          .and(page.locator("button:enabled"))
          .waitFor({ timeout: live ? 115000 : 12000 });
        await waitDone();
        assert.equal(await row.count(), 1);
        assert.equal(await text.inputValue(), "原会话的草稿仍在这里");
        await button("回答版本").click();
        await button("历史回答 1").waitFor();
        assert.equal(
          await page.locator(".auk-cws-versions [data-version]").innerText(),
          originalText,
        );
        await button("当前回答").click();
        await pause();
        await button("历史回答 1").click();
        await shot("versions");
        await pause();
        await page.getByText("编辑并分支", { exact: true }).click();
        const edit = page.getByLabel("修改后的问题");
        assert.equal(await edit.inputValue(), q);
        const updated = live ? "计算 18 + 23，只输出计算结果。" : "仅核对今天新建的工单";
        await edit.fill(updated);
        await shot("edit");
        await pause();
        await button("在新会话发送").click();
        await row.getByText(updated, { exact: true }).first().waitFor();
        await waitDone();
        assert.notEqual(await row.first().getAttribute("data-question"), original);
        assert.equal(
          (await row.first().locator("p").innerText()).trim(),
          live ? "41" : updated,
        );
        assert.equal(await text.inputValue(), "");
        await button("移至侧栏").click();
        await page.setViewportSize({ width: 360, height: 800 });
        assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
        await shot("branch");
        await pause();
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.reload();
        await page.locator("aside .auk-cws-title").filter({ hasText: q }).first().click();
        await button("回答版本").click();
        await button("历史回答 1").waitFor();
        assert.equal(await text.inputValue(), "原会话的草稿仍在这里");
        assert.equal(await row.first().getAttribute("data-question"), original);
        assert.equal(submits, 3);
        assert.deepEqual(errors, []);
        await pause();
        console.log(
          JSON.stringify({
            framework,
            engine: live ? "configured" : "echo",
            submits,
            answer: originalText,
            branch: live ? "41" : updated,
            checks:
              "personal memory, skip, revision, versions, branch, sidebar, reload, draft isolation",
          }),
        );
        continue;
      }
      const follow = "工单 QA-128 已关闭，工单 QA-372 等待处理。只返回等待处理的工单编号。";
      if (live) {
        await row.first().locator('[data-state="running"]').waitFor({ timeout: 30000 });
        stats.running = time();
        await text.fill(follow);
        await pause();
        await button("排到下一轮").click();
        await page
          .getByText(/已排队/)
          .first()
          .waitFor();
        stats.queued = time();
      }
      await text.fill("保留原会话的下一条草稿");
      if (live) {
        await page.context().setOffline(true);
        await page.waitForTimeout(1800);
        await page.context().setOffline(false);
        await row.nth(1).locator('[data-state="succeeded"]').waitFor({ timeout: 185000 });
        stats.deliveredBoth = time();
        assert.equal((await row.nth(1).locator("p").innerText()).trim(), "QA-372");
      }
      await row
        .first()
        .locator('[data-state="succeeded"]')
        .waitFor({ timeout: live ? 100000 : 12000 });
      assert.equal(await row.count(), live ? 2 : 1);
      const answer = await row.first().locator("p").innerText();
      if (live) assert.equal(answer.trim(), String(a + b));
      else assert.equal(answer, q);
      assert.equal(await text.inputValue(), "保留原会话的下一条草稿");
      await pause();
      await button("新建会话").click();
      await text.fill("第二个会话");
      await page.locator(".auk-cws-title").first().click();
      await row.first().waitFor();
      assert.equal(await text.inputValue(), "保留原会话的下一条草稿");
      await button("查看问题").click();
      await page.getByRole("navigation", { name: "问题索引" }).getByText(q).first().waitFor();
      await shot("main");
      await pause();
      await button("移至侧栏").click();
      await pause();
      await page.setViewportSize({ width: 360, height: 800 });
      assert.equal(await text.inputValue(), "保留原会话的下一条草稿");
      assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
      await button("分享此回答").first().click();
      await page.getByLabel("接收者").fill("local");
      await pause();
      await button("确认分享 24 小时").click();
      await button("撤销分享").waitFor();
      await pause();
      await button("撤销分享").click();
      await page.getByText("分享已撤销").waitFor();
      await button("关闭").click();
      await shot("sidebar");
      await pause();
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.reload();
      await row.first().waitFor();
      assert.equal(await text.inputValue(), "保留原会话的下一条草稿");
      assert.equal(await row.first().locator("p").innerText(), answer);
      assert.equal(submits, live ? 2 : 1);
      if (live) assert.equal(await row.nth(1).locator("p").innerText(), "QA-372");
      await pause();
      assert.deepEqual(errors, []);
      console.log(
        JSON.stringify({
          framework,
          engine: live ? "configured" : "echo",
          query: q,
          answer,
          submits,
          milliseconds: stats,
          ...(live ? { offlineRecovery: true, queueAnswer: "QA-372" } : {}),
          checks: "draft, directory, question, side panel, share, revoke, reload",
        }),
      );
    } catch (err) {
      if (page) {
        console.error(errors, (await page.locator("body").innerText()).slice(0, 350));
      }
      throw err;
    } finally {
      const video = page?.video();
      await page?.close();
      if (video && SESSION_VIDEO) await video.saveAs(join(SESSION_VIDEO, framework + ".webm"));
      server.kill("SIGTERM");
      await done;
    }
  }
} finally {
  await browser.close();
}
