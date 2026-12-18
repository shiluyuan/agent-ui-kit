// Optional product smoke test. Use an approved Ark source checkout.
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const ark = process.env.ARK_REPO;
const plugins = ark
  ? [
      {
        name: "ark-settings",
        setup(b) {
          b.onResolve({ filter: /^ark-settings$/ }, () => ({
            path: "settings",
            namespace: "ark",
          }));
          b.onLoad({ filter: /.*/, namespace: "ark" }, () => ({
            loader: "tsx",
            resolveDir: process.cwd(),
            contents: readFileSync(
              resolve(ark, "apps/web/src/components/ReadingSettings.tsx"),
              "utf8",
            ),
          }));
        },
      },
    ]
  : [];
const script = await build({
  bundle: true,
  write: false,
  jsx: "automatic",
  plugins,
  define: { "process.env.NODE_ENV": '"production"' },
  stdin: {
    resolveDir: process.cwd(),
    loader: "jsx",
    contents: `
 import {createSurfaceRegistry,mountActionForm,mountToolResult} from "@shiluyuan/agent-ui-kit/core";
 window.tools={createSurfaceRegistry,mountActionForm,mountToolResult};
 ${
   ark
     ? `import {ReadingSettings} from "ark-settings";
 import {createRoot} from "react-dom/client";
 createRoot(document.getElementById("ark")).render(<ReadingSettings bots={[{name:"测试伙伴",id:"agent-a"}]} />);`
     : ""
 }
`,
  },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://localhost:4567/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<main></main><div id="ark"></div>',
    }),
  );
  await page.goto("http://localhost:4567/");
  await page.addScriptTag({ content: script.outputFiles[0].text });
  const result = await page.evaluate(async () => {
    const { createSurfaceRegistry, mountActionForm, mountToolResult } =
      window.tools;
    const root = document.querySelector("main");
    const registry = createSurfaceRegistry((t) => t === "safe");
    let clean = 0;
    registry.register("safe", 1, {
      validate: (n) => Number.isFinite(n),
      mount: (target, n) => {
        target.textContent = String(n);
        return () => clean++;
      },
    });
    const frame = {
      surfaceId: "panel",
      type: "safe",
      version: 1,
      revision: 1,
      data: 17,
    };
    const results = [
      registry.render(root, frame),
      registry.render(root, frame),
    ];
    try {
      registry.render(root, { ...frame, revision: 2, data: "bad" });
    } catch {
      results.push(root.innerText);
    }
    results.push(
      registry.render(root, { ...frame, revision: 2, type: "unregistered" }),
      clean,
    );
    registry.delete("panel", 3);
    results.push(registry.render(root, frame));
    registry.dispose();
    const ctrl = new AbortController();
    await mountToolResult(
      root,
      [
        { type: "text", text: "<iframe>" },
        { type: "document", source: {} },
        { type: "video", source: {} },
        { type: "audio", source: {} },
      ],
      {
        signal: ctrl.signal,
        resolve: async (part) =>
          part.type === "document"
            ? undefined
            : {
                name: "sample",
                kind: "text",
                content: new Blob([], { type: part.type + "/mp4" }),
              },
      },
    );
    results.push(
      root.querySelectorAll("audio,video").length,
      root.querySelectorAll("iframe").length,
    );
    ctrl.abort();
    results.push(root.childElementCount);
    const options = [
      { label: "华东", value: "east" },
      { label: "华北", value: "north" },
    ];
    mountActionForm(root, {
      title: "查询参数",
      fields: [
        { kind: "date", id: "day", prompt: "日期" },
        { id: "area", kind: "multiple", prompt: "区域", options },
        { kind: "object", id: "source", prompt: "来源", options },
        { kind: "edit", id: "draft", prompt: "修改", value: "确认" },
      ],
      onAnswer: async (values) => {
        window.submitted = values;
      },
    });
    return results;
  });
  assert.deepEqual(result, [
    "rendered",
    "stale",
    "17",
    "fallback",
    1,
    "stale",
    2,
    0,
    0,
  ]);
  await page.locator("input[type=date]").fill("2026-06-18");
  await page.locator("main select[multiple]").selectOption(["east", "north"]);
  await page.locator("main select:not([multiple])").selectOption("north");
  await page.locator('button[type="submit"]').click();
  assert.deepEqual(await page.evaluate(() => window.submitted), {
    day: "2026-06-18",
    area: ["east", "north"],
    source: "north",
    draft: "确认",
  });
  if (ark) {
    await page.getByText("阅读排版", { exact: true }).click();
    const scope = page.getByLabel("排版应用范围"),
      size = page.getByLabel("正文字号", { exact: true });
    const initial = await size.inputValue();
    await scope.selectOption("agent-a");
    await size.fill("16");
    assert.equal(await size.inputValue(), "16");
    await scope.selectOption("");
    assert.equal(await size.inputValue(), initial);
    await scope.selectOption("agent-a");
    assert.equal(await size.inputValue(), "16");
    await page.getByText("恢复继承", { exact: true }).click();
    assert.equal(await size.inputValue(), initial);
    console.log("PASS Ark ReadingSettings global → agent → inherit");
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS trusted surfaces, media disposal, date, multiselect, object and edit form",
  );
} finally {
  await browser.close();
}
