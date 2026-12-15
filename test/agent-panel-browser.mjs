import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const { outputFiles } = await build({
  entryPoints: ["test/agent-panel-app.jsx"], outdir: "test-dist", write: false, bundle: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
const asset = ext => outputFiles.find(file => file.path.endsWith(ext)).text;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("https://panel.test/**", route => route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><style>
        body { margin: 0 }
        main > .auk { height: 48vh; display: flex }
        .workspace { flex: 1 1 0; min-width: 0 }
        .auk:has(> [data-mode=main]) > .workspace { display: none }
        @media (max-width: 640px) { .workspace { display: none } }
      </style><main></main>`,
    }));
    await page.goto("https://panel.test/?" + framework);
    await page.addStyleTag({ content: asset(".css") });
    await page.addScriptTag({ content: asset(".js") });
    const panels = page.locator(".auk-agent-panel");
    const panel = panels.first(), other = panels.last();
    const action = name => panel.locator('button[data-action="' + name + '"]');
    const editor = panel.getByRole("textbox");
    const divider = panel.getByRole("separator");
    const width = async expected => {
      await page.waitForFunction(value =>
        document.querySelector(".auk-agent-panel")?.offsetWidth === value, expected);
    };
    const fits = async () => assert.deepEqual(
      await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(
        ".auk-agent-panel, .auk-agent-panel-body, .auk-conversation, .auk-composer",
      )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)),
      [],
    );
    await panel.getByText(/^Line W/).waitFor();
    await width(400);
    await fits();
    assert.equal(await other.locator("button, [role=separator]").count(), 0);
    assert.equal(await other.getByRole("textbox").isDisabled(), true);
    await editor.fill("Unsent draft");
    await editor.evaluate(el => { window.original = el; el.setSelectionRange(1, 4); });
    const checkDraft = async () => {
      await editor.waitFor();
      assert.deepEqual(await editor.evaluate(el =>
        [el === window.original, el.value, el.selectionStart, el.selectionEnd]),
        [true, "Unsent draft", 1, 4]);
    };
    await page.evaluate(() => { window.freezePanel = true; });
    await action("main").click();
    await action("collapse").click();
    assert.equal(await editor.evaluate(el => el === document.activeElement), true);
    await width(400);
    await page.evaluate(() => { window.freezePanel = false; });
    await action("main").click();
    await width(1280);
    await checkDraft();
    assert.equal(await editor.evaluate(el => el === document.activeElement), true);
    await action("collapse").click();
    await action("expand").waitFor();
    await page.waitForFunction(() => document.activeElement.dataset.action === "expand");
    assert.equal(await editor.count(), 0);
    await page.evaluate(() => window.publish());
    await action("expand").press("Enter");
    await panel.getByText("Update while collapsed").waitFor();
    await page.waitForFunction(() => window.original === document.activeElement);
    await checkDraft();

    await page.evaluate(() => window.hostChange({ collapsed: true }));
    await page.waitForFunction(() => document.activeElement.dataset.action === "expand");
    await page.evaluate(() => window.hostChange({ collapsed: false }));
    await page.waitForFunction(() => window.original === document.activeElement);
    await checkDraft();

    await action("side").press("Space");
    await width(400);
    assert.equal(await action("main").evaluate(el => el === document.activeElement), true);
    await editor.focus();
    await action("collapse").click();
    await page.waitForFunction(() => document.activeElement.dataset.action === "expand");
    const workspace = page.locator(".workspace");
    await workspace.focus();
    await page.evaluate(() => window.hostChange({ collapsed: false }));
    await editor.waitFor();
    assert.equal(await workspace.evaluate(el => el === document.activeElement), true);

    await divider.press("ArrowLeft");
    await width(416);
    await divider.press("End");
    await width(620);
    await divider.press("Home");
    await width(300);
    const rect = await divider.boundingBox();
    await page.mouse.move(rect.x + 3, rect.y + 30);
    await page.mouse.down();
    await page.mouse.move(rect.x - 97, rect.y + 30);
    await page.mouse.up();
    await width(400);
    await panel.evaluate(el => { el.dir = "rtl"; });
    await divider.press("ArrowRight");
    await width(416);
    await panel.evaluate(el => { el.dir = "ltr"; });
    await page.setViewportSize({ width: 320, height: 640 });
    await width(320);
    await fits();
    await action("main").click();
    await action("side").waitFor();
    await fits();
    await checkDraft();
    await action("side").click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await width(416);
    assert.equal(await other.getByRole("textbox").inputValue(), "Other draft");
    assert.equal((await other.boundingBox()).width, 350);
    assert.deepEqual(await page.evaluate(() => window.log), { subscriptions: 1, closed: 0, sent: [] });
    await editor.press("Enter");
    await page.waitForFunction(() => window.original.value === "");
    assert.deepEqual(await page.evaluate(() => window.log.sent), [{ sessionId: "a", text: "Unsent draft" }]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS", framework, "panel switching, focus, live draft, isolation, resizing and 320px content");
  }
} finally {
  await browser.close();
}
