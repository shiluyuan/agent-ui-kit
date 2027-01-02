import assert from "node:assert/strict";
import { openBrowserHost } from "./browser-host.mjs";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";
const host = await openBrowserHost({ app: "test/decisions-app.jsx" });
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"])
    for (const width of [360, 1280]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.setDefaultTimeout(6000);
      await page.goto(host.url + "?" + framework);
      await page.getByLabel("Name").fill("Alice");
      await page.getByLabel("Two").check();
      await page.getByLabel("Edit").check();
      await page.getByLabel("Read").check();
      await page.getByLabel("Lee 交换分工").selectOption("1");
      await page.getByLabel("Lee 的分工").fill("Revised");
      await page.getByLabel(/采用修改 1/).uncheck();
      assert.deepEqual(JSON.parse(await page.locator("output").textContent()), {
        answers: ["Alice", "Two", ["Edit", "Read"]],
        titles: ["Revised", "Review"],
        selected: [1],
      });
      assert.equal(await page.locator("img").count(), 0);
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.deepEqual(errors, []);
      console.log("PASS", framework, width);
      await page.close();
    }
} finally {
  await browser.close();
  await host.close();
}
