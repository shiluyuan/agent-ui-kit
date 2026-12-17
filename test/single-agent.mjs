// KERNEL_DIR, CHROMIUM_PATH and the two local host packages are required.
// Optionally pass a disposable generated --durable project as the only argument.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
const root = mkdtempSync(join(tmpdir(), "solo-test-"));
const project = process.argv[2] ? resolve(process.argv[2]) : undefined;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
let server, url;
async function start(framework) {
  const child = (server = spawn(
    process.execPath,
    [
      project
        ? join(project, "start.mjs")
        : resolve(import.meta.dirname, "../examples/starter/server.mjs"),
    ],
    {
      cwd: project ?? root,
      env: {
        PATH: process.env.PATH,
        TMPDIR: root,
        PORT: "0",
        KERNEL_DIR: process.env.KERNEL_DIR,
        AGENT_SINGLE_DIR: join(root, framework),
        AGENT_FRAMEWORK: framework,
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  ));
  const [line] = await Promise.race([
    once(child.stdout, "data", { signal: AbortSignal.timeout(20000) }),
    once(child, "exit").then(() => [""]),
  ]);
  url = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert(url, "server must start");
}
async function stop() {
  if (!server || server.exitCode !== null) return;
  const exited = once(server, "exit");
  server.kill();
  await exited;
  server = undefined;
}
try {
  for (const framework of project ? ["installed"] : ["react", "vue"]) {
    await start(framework);
    const page = await browser.newPage({
      viewport: { width: 1024, height: 740 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(9000);
    const open = async () => {
      await page.goto(url);
      if (
        (await page.locator("html").getAttribute("data-template")) ===
        "floating"
      )
        await page
          .getByRole("button", { name: "打开助手", exact: true })
          .click();
      await page.getByLabel("切换会话").waitFor();
    };
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const input = page.getByRole("textbox", { name: "消息", exact: true });
    const view = async () =>
      (await (await fetch(url + "/state")).json()).single;
    const title = (text) =>
      page.locator(".auk-single summary").filter({ hasText: text });
    await open();
    const original = await view();
    await title("记忆").click();
    await page.getByLabel("记忆名称").fill("座位");
    await page.getByLabel("记忆内容").fill("靠窗");
    await button("记住").click();
    await title("记忆 · 1").waitFor();
    await title("记忆").click();
    await page.getByLabel("记忆内容").first().fill("靠过道");
    await button("更新").click();
    await page
      .locator(".auk-single details[open]")
      .waitFor({ state: "hidden" });
    assert.equal((await view()).memories[0].content, "靠过道");
    await input.fill("测试 🌱");
    await input.press("Enter");
    await page
      .locator("article.auk-assistant")
      .filter({ hasText: "测试 🌱" })
      .waitFor();
    await button("发送 ↑").waitFor();
    const completed = await view();
    assert.equal(completed.turns[0].status, "succeeded");
    const stale = await fetch(url + "/change", {
      method: "POST",
      headers: { origin: url, "content-type": "application/json" },
      body: JSON.stringify({ ...original, action: { type: "new" } }),
    });
    assert.equal(stale.status, 409);
    await stop();
    await start(framework);
    await open();
    await page.locator("article.auk-assistant").waitFor();
    await title("历史").click();
    await button("编辑重发").click();
    await page.waitForFunction(
      () =>
        document.querySelector('textarea[aria-label="消息"]').value ===
        "测试 🌱",
    );
    assert.equal((await view()).turns.length, 0);
    await input.fill("新的分支");
    await input.press("Enter");
    await page
      .locator("article.auk-assistant")
      .filter({ hasText: "新的分支" })
      .waitFor();
    await button("发送 ↑").waitFor();
    await page.getByLabel("切换会话").selectOption(original.sessionId);
    await page
      .locator("article.auk-assistant")
      .filter({ hasText: "测试 🌱" })
      .waitFor();
    await page.setViewportSize({ width: 360, height: 765 });
    await title("历史").click();
    await button("继续生成").click();
    await page.waitForFunction(() =>
      document
        .querySelector('textarea[aria-label="消息"]')
        .value.includes("> 测试 🌱"),
    );
    assert.equal((await view()).turns.length, 1);
    await input.fill("");
    await title("记忆").click();
    assert.equal(
      await page.getByLabel("记忆内容").first().inputValue(),
      "靠过道",
    );
    assert(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.querySelector(".auk-single").scrollWidth <=
            document.querySelector(".auk-single").clientWidth + 1,
      ),
    );
    if (process.env.SINGLE_SHOTS)
      await page.screenshot({
        path: join(process.env.SINGLE_SHOTS, framework + ".png"),
      });
    page.once("dialog", (d) => d.accept());
    await button("忘记").click();
    await title("记忆 · 0").waitFor();
    assert.equal((await view()).memories.length, 0);
    assert.deepEqual(errors, []);
    await page.close();
    await stop();
    console.log(
      "PASS",
      framework,
      "memory create/correct/forget, stale rejection, restart, edit fork, switch and continue, desktop and narrow",
    );
  }
} finally {
  await stop();
  await browser.close();
  rmSync(root, { recursive: true, force: true });
}
