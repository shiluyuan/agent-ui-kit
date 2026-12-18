import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"]) {
    const child = spawn(
      process.execPath,
      [resolve(import.meta.dirname, "../examples/starter/server.mjs")],
      {
        env: {
          PATH: process.env.PATH,
          PORT: "0",
          AGENT_FRAMEWORK: framework,
          AGENT_TEMPLATE: "sidebar",
          KERNEL_DIR: process.env.KERNEL_DIR,
        },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    try {
      const [line] = await once(child.stdout, "data", {
        signal: AbortSignal.timeout(15000),
      });
      const url = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
      const p = await browser.newPage({
        viewport: { width: 1280, height: 800 },
      });
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      p.setDefaultTimeout(8000);
      const btn = (name) => p.getByRole("button", { name, exact: true });
      const input = p.getByRole("textbox", { name: "消息", exact: true });
      const edit = () => btn("阅读排版").click();
      const preset = p.getByLabel("排版预设", { exact: true });
      const size = () =>
        p
          .locator(".auk-assistant p")
          .last()
          .evaluate((el) => [
            getComputedStyle(el).fontSize,
            getComputedStyle(el).lineHeight,
          ]);
      await p.goto(url);
      await input.fill(
        "### 结论\n\n" +
          Array.from({ length: 35 }, (_, i) => "排版验证 " + i).join("\n\n"),
      );
      await input.press("Enter");
      await p.locator(".auk-assistant p").last().waitFor();
      await input.fill("未发送的草稿");
      assert.deepEqual(await size(), ["13px", "19.5px"]);
      const history = p.locator("main:has(.auk-message)").last();
      await history.evaluate((el) => {
        const paragraph = el.querySelectorAll(".auk-assistant p")[6];
        el.scrollTop +=
          paragraph.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          8;
      });
      const settle = () =>
        p.evaluate(
          () =>
            new Promise((r) =>
              requestAnimationFrame(() => requestAnimationFrame(r)),
            ),
        );
      await settle();
      const marker = await history.evaluate((el) => {
        const top = el.getBoundingClientRect().top;
        const node = Array.from(el.querySelectorAll(".auk-assistant p")).find(
          (n) => n.getBoundingClientRect().top >= top,
        );
        return [node.textContent, node.getBoundingClientRect().top - top];
      });
      await edit();
      await preset.selectOption("research");
      await settle();
      const y =
        (
          await p
            .locator(".auk-assistant")
            .getByText(marker[0], { exact: true })
            .first()
            .boundingBox()
        ).y - (await history.boundingBox()).y;
      assert.ok(
        Math.abs(marker[1] - y) < 3,
        `moving text: ${marker[1]} to ${y}`,
      );
      assert.deepEqual(await size(), ["15px", "26.25px"]);
      const field = p.getByRole("slider", { name: "正文字号" });
      await field.press("ArrowRight");
      assert.deepEqual(await size(), ["16px", "28px"]);
      const dl = p.waitForEvent("download");
      await btn("导出").click();
      const data = await readFile(await (await dl).path());
      assert.deepEqual(JSON.parse(data).typography, {
        preset: "research",
        fontSizeBody: 16,
      });
      await btn("恢复默认").click();
      const upload = p.getByLabel("导入排版配置", { exact: true });
      await upload.setInputFiles({
        name: "bad.json",
        mimeType: "application/json",
        buffer: Buffer.from("{}"),
      });
      await p.getByText(/导入失败/).waitFor();
      assert.deepEqual(await size(), ["13px", "19.5px"]);
      await upload.setInputFiles({
        name: "profile.json",
        mimeType: "application/json",
        buffer: data,
      });
      await p.getByText(/已导入排版配置/).waitFor();
      assert.deepEqual(await size(), ["16px", "28px"]);
      await p.keyboard.press("Escape");
      assert.equal(await input.inputValue(), "未发送的草稿");
      await btn("切换到主对话").click();
      assert.deepEqual(await size(), ["14px", "21.7px"]);
      await p.goto(url + "/?mode=side");
      await p.locator(".auk-assistant p").last().waitFor();
      assert.deepEqual(await size(), ["16px", "28px"]);
      await p.setViewportSize({ width: 320, height: 690 });
      await edit();
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= 320 &&
            document.querySelector("#type-settings").getBoundingClientRect()
              .right <= 320,
        ),
      );
      await btn("恢复默认").click();
      await btn("关闭排版").click();
      assert.deepEqual(await size(), ["13px", "19.5px"]);
      assert.deepEqual(errors, []);
      await p.close();
      console.log(
        "PASS",
        framework,
        "typography, preset, local override, validation, export, import, draft, reload, narrow",
      );
    } finally {
      if (child.exitCode === null) {
        const stopped = once(child, "exit");
        child.kill();
        await stopped;
      }
    }
  }
} finally {
  await browser.close();
}
