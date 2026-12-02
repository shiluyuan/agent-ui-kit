import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { openBrowserHost } from "../browser-host.mjs";

const stages = { scira: ["sources"], "assistant-ui": ["actions"], kokonut: ["loading", "approval"], "voice-studio": ["audio"] };
export const featureRecipes = Object.keys(stages);

// One second of deterministic PCM audio, served only by the test host.
function wav() {
  const rate = 8000, buffer = Buffer.alloc(44 + rate * 2);
  buffer.write("RIFF"); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate*2, 28); buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34); buffer.write("data", 36); buffer.writeUInt32LE(rate*2, 40);
  for (let i = 0; i < rate; i++) buffer.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*220*i/rate)), 44+i*2);
  return buffer;
}
export function featureHost() {
  return openBrowserHost({ app: "test/visual/feature-scene.jsx", handleRequest(url, _req, res) {
    if (url.pathname !== "/audio.wav") return false;
    res.writeHead(200, { "Content-Type": "audio/wav" }); res.end(wav()); return true;
  } });
}

export async function captureFeatures(page, host, device, framework, width, output) {
  const cases = [];
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: host.url });
  for (const [recipe, scenes] of Object.entries(stages)) for (const stage of scenes) {
    const key = [device, framework, recipe, stage].join("-");
    await page.goto(host.url + "?" + new URLSearchParams({ framework, recipe, stage }));
    await page.getByRole("heading").waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (stage === "sources") {
      await page.getByLabel("Research papers").check();
      assert.ok(await page.getByLabel("Research papers").isChecked(), key);
      assert.equal(await page.getByLabel("Web", {exact:true}).isChecked(), false);
    }
    if (stage === "actions") {
      await page.getByRole("button", {name:"Copy reply"}).click();
      await page.getByRole("button", {name:"Copied"}).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "The release is ready for review.");
    }
    if (stage === "loading") {
      await page.getByText("Reading project files").waitFor();
      assert.equal(await page.getByRole("progressbar").evaluate(el => el.position), 0.4);
    }
    if (stage === "approval") await page.getByRole("button", {name:"Allow export"}).waitFor();
    if (stage === "audio") {
      await page.waitForFunction(() => document.querySelector("audio")?.duration === 1);
      await page.locator("audio").evaluate(async el => { el.muted = true; await el.play(); el.pause(); el.currentTime = 0; });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, key + " overflow");
    const file = "actual/" + key + ".png";
    await page.screenshot({ path: fileURLToPath(new URL(file, output)), animations: "disabled", caret: "hide" });
    if (stage === "approval") {
      const allow = page.getByRole("button", {name:"Allow export"});
      await allow.click();
      await allow.waitFor({state:"detached"});
      await page.getByText("Allow export", {exact:true}).waitFor();
    }
    cases.push({ device, framework, recipe, stage, key, file });
  }
  return cases;
}
