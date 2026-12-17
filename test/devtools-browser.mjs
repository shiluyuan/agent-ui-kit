// CHROMIUM_PATH=/path/to/chromium node test/devtools-browser.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import {
  createTrace,
  inspect,
  exportTrace,
} from "../examples/devtools/trace.js";

const secret = "PRIVATE_canary";
const base = Date.parse("2025-06-01T13:22:43.000Z");
const sample = (sequence, type, offset, fields = {}) => ({
  sessionId: secret + "/session",
  runId: secret + "/run",
  sequence,
  type,
  createdAt: new Date(base + offset).toISOString(),
  data: {
    text: secret,
    input: { token: secret },
    output: secret,
    file: "/home/" + secret,
  },
  ...fields,
});
const stream = [
  sample(1, "run.started", 0),
  sample(2, "message.completed", 20, { role: "user" }),
  sample(3, "reasoning.delta", 90, {
    data: { visibility: "public-summary", text: secret },
  }),
  sample(4, "tool.started", 125),
  sample(5, "message.delta", 460, {
    data: { role: "assistant", text: secret },
  }),
  sample(5, "message.delta", 460, { source: "replay", role: "assistant" }),
  sample(5, "tool.started", 460, { source: "history" }),
  sample(6, "run.status", 1260, { status: "succeeded", error: secret }),
];
const other = sample(1, "run.started", 0, {
  sessionId: "__proto__",
  source: "history",
});
const trace = createTrace();
for (const record of stream)
  assert(
    trace.record(record, Date.parse(record.createdAt) + record.sequence * 10),
  );
const result = inspect(trace.snapshot().events);
assert.deepEqual(result.metrics, {
  session: "S1",
  run: "R1",
  firstMs: 460,
  durationMs: 1260,
  delayP95Ms: 60,
  unique: 6,
  duplicates: 1,
  conflicts: 1,
});
assert.equal(result.rows[5].mark, "duplicate");
assert.equal(result.rows[6].mark, "conflict");
assert.equal(result.rows[6].delay, null);
assert.equal(inspect(result.rows.slice(0, 4)).metrics.firstMs, null);
assert.deepEqual(
  JSON.stringify(exportTrace(result, 0)).includes(secret),
  false,
);
assert(trace.record(other));
assert.equal(inspect(trace.snapshot().events).metrics.run, "R2");
for (const bad of [
  null,
  [],
  { ...other, source: secret },
  { ...other, type: secret },
  { ...other, runId: {} },
  { ...other, sequence: NaN },
  { ...other, sequence: 0 },
  { ...other, sessionId: " " },
  new Proxy(
    {},
    {
      getOwnPropertyDescriptor() {
        throw Error();
      },
    },
  ),
]) {
  assert(!trace.record(bad));
}
assert(
  trace.record({
    ...other,
    sequence: 2,
    type: "run.status",
    status: secret,
    get text() {
      throw Error();
    },
  }),
);
assert(!JSON.stringify(trace.snapshot()).includes(secret));
const limited = createTrace(2);
for (const row of [stream[0], other, other, stream[0]]) limited.record(row);
assert.equal(limited.snapshot().omitted, 2);
assert.deepEqual(
  limited.snapshot().events.map((e) => e.session),
  ["S2", "S3"],
);
limited.clear();
assert.deepEqual(limited.snapshot(), { events: [], omitted: 0 });

const { outputFiles } = await build({
  stdin: {
    contents:
      'import {mountDevtools} from "./index.js"; window.unmount = mountDevtools();',
    resolveDir: join(import.meta.dirname, "../examples/devtools"),
  },
  bundle: true,
  write: false,
  outfile: "test.js",
  minify: true,
  platform: "browser",
});
const observe = await build({
  entryPoints: [join(import.meta.dirname, "../examples/observe.js")],
  bundle: true,
  write: false,
  outfile: "observe.js",
  minify: true,
  platform: "browser",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
});
try {
  for (const width of [1280, 375, 320]) {
    const height = width === 320 ? 568 : 800;
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: width < 500,
      hasTouch: width < 500,
    });
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date(base + 1300));
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (req) => errors.push(req.url()));
    await page.setContent(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#f7f9ff">',
    );
    await page.addStyleTag({
      content: outputFiles.find((file) => file.path.endsWith(".css")).text,
    });
    await page.addScriptTag({
      content: outputFiles.find((file) => file.path.endsWith(".js")).text,
    });
    const send = (events) =>
      page.evaluate((records) => {
        for (const detail of records)
          window.dispatchEvent(new CustomEvent("agent:diagnostic", { detail }));
      }, events);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const panel = page.getByRole("region", { name: "事件调试" });
    const rows = panel.locator("li.aid-line");
    const filter = page.getByLabel("筛选会话");
    await send([other, ...stream]);
    await button("打开事件调试").click();
    assert.equal(await rows.count(), 9);
    await filter.selectOption("S2");
    assert.equal(await rows.count(), 8);
    assert.match(await panel.innerText(), /460 ms/);
    assert(!(await panel.innerHTML()).includes(secret));
    assert(
      await panel.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          el.getBoundingClientRect().right <= innerWidth &&
          el.getBoundingClientRect().bottom <= innerHeight &&
          [...el.querySelectorAll(".aid-controls,.aid-events,.aid-line")].every(
            (node) => node.scrollWidth <= node.clientWidth,
          ),
      ),
    );
    if (process.env.INSPECT_SHOTS)
      await panel.screenshot({
        path: join(process.env.INSPECT_SHOTS, "debug-" + width + ".png"),
      });
    await button("暂停").click();
    await send([sample(7, "artifact.saved", 1400)]);
    await panel.getByText("暂停 +1").waitFor();
    assert.equal(await rows.count(), 8);
    await button("从头").click();
    assert.equal(await rows.count(), 1);
    await button("下一步").click();
    assert.equal(await rows.count(), 2);
    await button("上一步").click();
    assert.equal(await rows.count(), 1);
    assert.doesNotMatch(await panel.innerText(), /460 ms/);
    async function download() {
      const [item] = await Promise.all([
        page.waitForEvent("download"),
        button("导出 JSON").click(),
      ]);
      assert.equal(item.suggestedFilename(), "agent-diagnostic.json");
      const json = await readFile(await item.path(), "utf8");
      assert.doesNotMatch(
        json,
        /PRIVATE_canary|__proto__|2025-06|createdAt|sessionId|runId|file|output|token/,
      );
      return JSON.parse(json);
    }
    assert.equal((await download()).events.length, 1);
    await button("继续").click();
    assert.equal(await rows.count(), 9);
    const exported = await download();
    assert.deepEqual(
      exported.events.map((e) => e.sequence),
      [1, 2, 3, 4, 5, 5, 5, 6, 7],
    );
    assert.equal(exported.metrics.duplicates, 1);
    assert.equal(exported.metrics.conflicts, 1);
    assert.equal(exported.metrics.durationMs, 1260);
    await filter.selectOption("S1");
    await page.keyboard.press("Escape");
    assert(
      await button("打开事件调试").evaluate(
        (el) => el === document.activeElement,
      ),
    );
    await send(
      Array.from({ length: 1001 }, (_, i) =>
        sample(i + 10, "terminal.output", i),
      ),
    );
    await button("打开事件调试").click();
    assert.equal(await filter.inputValue(), "S1");
    assert.equal(await rows.count(), 0);
    assert.equal((await download()).events.length, 0);
    await filter.selectOption("S2");
    assert.equal(await rows.count(), 100);
    assert.match(await panel.innerText(), /已淘汰 11/);
    await button("清空").click();
    assert.equal(await rows.count(), 0);
    await page.evaluate(() => window.unmount());
    assert.equal(await page.locator(".agent-inspect").count(), 0);
    // Check the real template adapter separately from the untrusted CustomEvent tests.
    await page.addScriptTag({
      content: observe.outputFiles.find((file) => file.path.endsWith(".js"))
        .text,
    });
    const detail = await page.evaluate(
      (row) => {
        let seen;
        window.addEventListener(
          "agent:diagnostic",
          (event) => {
            seen = event.detail;
          },
          { once: true },
        );
        window.agentInspect(row, "live");
        return seen;
      },
      { ...stream[4], sessionId: "abc", runId: "def" },
    );
    assert.equal(detail.type, "message.delta");
    assert.equal(detail.role, "assistant");
    assert(!JSON.stringify(detail).includes(secret));
    await button("打开事件调试").click();
    assert.equal(await rows.count(), 1);
    assert.match(await rows.innerText(), /message.delta/);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Inspect OK", width, height);
  }
} finally {
  await browser.close();
}
