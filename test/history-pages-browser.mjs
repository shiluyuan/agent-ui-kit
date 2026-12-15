import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createHistoryIndex, replayEvents } from "../dist/core/index.js";
import { openBrowserHost } from "./browser-host.mjs";
import { historyFixture, sessionId, runId } from "./support/history-fixture.mjs";

const count = 100000;
const { events, event } = historyFixture(count - 1, true);
// Both clients start on the same live message, including its initial text.
events.push(event({ runId, type: "message.snapshot", data: {
  role: "assistant", messageId: "stream", text: "Live",
} }));
const raw = JSON.stringify(events);
const before = performance.now();
const state = replayEvents(sessionId, events);
const reduced = performance.now();
const index = createHistoryIndex(state);
const built = performance.now();
assert.equal(state.entries.size, count);
const round = value => Math.round(value * 10) / 10;
const percentile = (values, p) => round(values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]);
console.log(JSON.stringify({
  hostEntries: count, hostReplayMs: round(reduced - before), indexMs: round(built - reduced),
  logBytes: Buffer.byteLength(raw), pageBytes: Buffer.byteLength(JSON.stringify(index.page())),
}));
const server = await openBrowserHost({
  app: "test/history-pages-app.jsx",
  handleRequest(url, req, res) {
    if (!["/events", "/window"].includes(url.pathname)) return false;
    const before = url.searchParams.get("before");
    const payload = url.pathname === "/events" ? raw : JSON.stringify(index.page({
      before: before ? JSON.parse(before) : undefined,
      aroundKey: url.searchParams.get("key") ?? undefined,
    }));
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(payload);
    return true;
  },
});

let browser;
const width = 1280;
async function sample(framework, mode, checkNavigation) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.goto(server.url + "?" + framework + "&pane&" + mode);
    const old = page.getByRole("button", { name: "Archive", exact: true });
    await old.waitFor();
    const phases = await page.evaluate(() => {
      const { readyAt, ...timings } = window.phases;
      const mountMs = performance.now();
      return { ...timings, renderAndWaitMs: mountMs - readyAt, mountMs };
    });
    assert.equal(await page.locator(".auk-conversation > :not(button)").count(), 51);
    const transcript = await page.locator(".auk-conversation > :not(button)").allTextContents();
    const updates = [];
    for (let n = 0; n < 12; n++) updates.push(await page.evaluate(async token => {
      const before = performance.now();
      window.stream(token);
      while (!document.querySelector(".auk-conversation").textContent.includes(token.trim())) {
        if (performance.now() - before > 5000) throw Error("missing delta");
        await new Promise(requestAnimationFrame);
      }
      await new Promise(requestAnimationFrame);
      return performance.now() - before;
    }, " step-" + n + ";"));
    const session = await page.context().newCDPSession(page);
    const heap = (await session.send("Runtime.getHeapUsage")).usedSize;
    await old.click();
    await old.waitFor({ state: "detached" });
    if (checkNavigation) {
      // Use a fresh view at the original revision for cursor and reference tests.
      await page.reload();
      await old.waitFor();
      await page.evaluate(() => window.navigate("earlier"));
      await page.getByText("Note 99903", { exact: true }).waitFor();
      await page.evaluate(() => window.navigate("jump"));
      await page.getByText("Note 3", { exact: true }).waitFor();
      await page.evaluate(() => window.navigate("latest"));
      await page.getByText("Note 99997", { exact: true }).waitFor();
      assert.equal(await old.count(), 1);
    }
    assert.deepEqual(errors, []);
    return { phases, updates, heap, transcript };
  } finally { await page.close(); }
}

try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  for (const framework of ["react", "vue"]) {
    const samples = { replay: [], paged: [] };
    for (let i = 0; i < 3; i++) {
      for (const mode of i % 2 ? ["paged", "replay"] : ["replay", "paged"])
        samples[mode].push(await sample(framework, mode, mode === "paged" && i === 0));
      assert.deepEqual(samples.paged[i].transcript, samples.replay[i].transcript);
    }
    for (const [mode, runs] of Object.entries(samples)) {
      const medians = Object.fromEntries(Object.keys(runs[0].phases)
        .map(key => [key, percentile(runs.map(r => r.phases[key]), .5)]));
      console.log(JSON.stringify({
        framework, mode, width, browser: browser.version(), ...medians,
        deltaPaintP95Ms: percentile(runs.flatMap(r => r.updates), .95),
        maxSampledJsHeapMiB: Math.ceil(Math.max(...runs.map(r => r.heap)) / 1024 ** 2),
      }));
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
