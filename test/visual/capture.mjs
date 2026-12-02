import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { openBrowserHost } from "../browser-host.mjs";
import { featureHost, captureFeatures, featureRecipes } from "./feature-capture.mjs";
import { templateAppearance } from "../../examples/template-appearance.mjs";

const output = new URL("../../visual-output/", import.meta.url);
await mkdir(new URL("actual/", output), { recursive: true });
const host = await openBrowserHost({ app: "test/visual/scene.jsx" });
let browser, features;
try {
  features = await featureHost();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
    args: ["--no-sandbox"],
  });
  const errors = [];
  const cases = [];
  for (const [device, viewport] of Object.entries({
    Desktop: { width: 1363, height: 936 }, Mobile: { width: 390, height: 844 },
  })) {
    const page = await browser.newPage({
      viewport, deviceScaleFactor: 1, reducedMotion: "reduce", colorScheme: "light", locale: "en-US",
    });
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    for (const framework of ["react", "vue"]) {
      cases.push(...await captureFeatures(page, features, device, framework, viewport.width, output));
      for (const recipe of Object.keys(templateAppearance).filter(key => !featureRecipes.includes(key))) {
        for (const stage of ["empty", "streaming", "tool", "approval"]) {
          const key = [device, framework, recipe, stage].join("-");
          await page.goto(host.url + "?" + new URLSearchParams({ framework, recipe, stage }));
          await page.getByRole("textbox", { name: "Message" }).waitFor();
          await page.evaluate(() => document.fonts.ready.then(() => true));
          assert.equal(await page.locator(".auk-message").count(), stage === "empty" ? 0 : 2, key);
          if (stage === "streaming") await page.getByText("I found a difference in the release dates.").waitFor();
          if (stage === "tool" || stage === "approval") {
            await page.getByText("Release A: Monday", { exact: false }).waitFor();
            assert.ok(await page.locator("details.auk-process").evaluate(element => element.open), key);
          }
          if (stage === "approval") {
            assert.ok(await page.getByRole("button", { name: "Allow export" }).isEnabled(), key);
          }

          const geometry = await page.evaluate(() => {
            const box = selector => {
              const element = document.querySelector(selector);
              if (!element) return null;
              const { x, y, width, height } = element.getBoundingClientRect();
              return [x, y, width, height];
            };
            return {
              input: box(".input-panel"), sidebar: box(".auk-sidebar"), inspector: box(".auk-inspector"),
              transcript: box(".auk-conversation"), user: box(".auk-user"), assistant: box(".auk-assistant"),
              width: document.documentElement.scrollWidth,
              background: getComputedStyle(document.querySelector(".auk")).backgroundColor,
            };
          });
          assert.equal(geometry.width, viewport.width, key + " overflow");
          if (recipe === "morphic" && stage === "empty") {
            // JPEG boundaries and browser subpixel rounding allow a 4px inset.
            const expected = device === "Desktop" ? [298, 353, 768, 127] : [16, 419, 358, 114];
            expected.forEach((value, i) => assert.ok(Math.abs(geometry.input[i] - value) <= 4,
              key + " input " + JSON.stringify(geometry.input)));
            assert.equal(geometry.background, "rgb(252, 252, 252)", key);
          }
          if (recipe.startsWith("lobe") && stage !== "empty") {
            assert.equal(geometry.background, "rgb(248, 248, 248)", key);
            if (recipe === "lobe-bubble") assert.ok(geometry.user[0] > geometry.assistant[0], key);
            else assert.deepEqual([geometry.user[0], geometry.user[2]], [geometry.assistant[0], geometry.assistant[2]], key);
          }
          if (recipe === "solid-glass") {
            if (device === "Desktop") {
              assert.equal(geometry.sidebar[2], 216, key);
              assert.equal(geometry.transcript[2], 600, key);
              assert.equal(geometry.inspector[2], 268, key);
            } else {
              assert.ok(geometry.sidebar[1] < geometry.transcript[1], key);
              assert.ok(geometry.inspector[1] >= geometry.transcript[1], key);
            }
          }
          const file = "actual/" + key + ".png";
          await page.screenshot({
            path: fileURLToPath(new URL(file, output)), animations: "disabled", caret: "hide",
          });
          cases.push({ device, framework, recipe, stage, key, file, geometry });
        }
      }
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  await writeFile(new URL("captures.json", output), JSON.stringify({ browser: browser.version(), cases }, null, 2));
  console.log("Captured", cases.length, "views with layout and event assertions.");
} finally {
  await browser?.close();
  await features?.close();
  await host.close();
}
