import { chromium } from "playwright-core";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { serve } from "../examples/designer/serve.mjs";
import { datasetCsv, importAgentDesign } from "@shiluyuan/agent-ui-kit/core";
const csv = datasetCsv({
  columns: ["=evil", "B"],
  rows: [
    [" \t+cmd", -2],
    ['"a,b"', null],
  ],
});
assert.equal(csv, '\ufeff"\'=evil","B"\r\n"\' \t+cmd","-2"\r\n"""a,b""",""');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--no-sandbox"],
});
const { server, url } = await serve();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 780 },
  });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning")
      console.log(msg.text().slice(0, 164));
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(process.env.DESIGNER_URL ?? url);
  const q = (s) => page.locator(s),
    part = (v) => q('#demo [data-component="' + v + '"]');
  await q('[data-page="components"]').click();
  await part("chart").locator("svg").waitFor();
  assert.equal(await q("#demo section").count(), 7);
  if (process.env.SCREENSHOT)
    await page.screenshot({ path: process.env.SCREENSHOT });
  for (const [index, selector] of [
    [1, "rect"],
    [2, "polyline"],
    [3, "circle"],
  ]) {
    await part("chart").locator("select").selectOption({ index });
    assert.ok(await part("chart").locator(selector).count());
  }
  await part("filters").locator("select").selectOption({ index: 1 });
  assert.equal(await part("table").locator("tbody tr").count(), 1);
  await part("sql").locator("textarea").fill("SELECT * FROM demo LIMIT 2");
  await part("sql").getByText("运行查询").click();
  assert.equal(await part("sql").locator("tbody tr").count(), 2);
  await part("review").locator("select").selectOption({ index: 1 });
  await part("review").locator(".dw-add button").click();
  await part("review").locator("input:visible").fill("核对口径");
  await part("review").getByText("提交评论").filter({ visible: true }).click();
  await part("review").getByText("核对口径").waitFor();
  await q('[aria-label="上移数据明细"]').click();
  await q("#components input").last().uncheck();
  const wait = page.waitForEvent("download");
  await q("#export").click();
  const file = await (await wait).path(),
    saved = importAgentDesign(await readFile(file, "utf8"));
  assert.equal(saved.components[0], "table");
  assert.equal(saved.components.length, 6);
  await page.reload();
  await q('[data-page="components"]').click();
  assert.equal(await q("#demo section").count(), 6);
  const js = (
    await build({
      stdin: {
        contents:
          'import {mountDataWorkspace} from "@shiluyuan/agent-ui-kit/core";window.mount=mountDataWorkspace',
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
    })
  ).outputFiles[0].text;
  await page.addScriptTag({ content: js });
  await page.evaluate(() => {
    const root = document.createElement("div");
    document.body.replaceChildren(root);
    window.closeView = window.mount(root, {
      data: {
        columns: ["序号", "文本"],
        rows: Array.from({ length: 20000 }, (_, i) => [i, "测试" + i]),
      },
      sql: "SELECT 1",
      query: (_, signal) =>
        new Promise((resolve) => {
          signal.onabort = () => {
            window.cancelled = true;
            resolve({ columns: ["A"], rows: [[1]] });
          };
        }),
    });
  });
  assert.ok((await q("tbody tr").count()) < 30);
  await q(".dw-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await q("tbody").getByText("测试19999", { exact: true }).waitFor();
  await q("th button").first().click();
  await q("th button").first().click();
  assert.equal(await q("tbody td").first().textContent(), "19999");
  await q(".dw-tools input").first().fill("测试19999");
  assert.equal(await q("tbody tr").count(), 1);
  await page.getByText("运行查询").click();
  await page.getByText("取消", { exact: true }).click();
  assert.equal(await page.evaluate(() => window.cancelled), true);
  if (process.env.DOCX && process.env.XLSX) {
    const files = await Promise.all(
      [process.env.DOCX, process.env.XLSX].map(async (f) =>
        (await readFile(f)).toString("base64"),
      ),
    );
    await page.evaluate((files) => {
      window.closeView();
      window.closeView = window.mount(document.body, {
        files: files.map((b, i) => ({
          kind: i ? "xlsx" : "docx",
          name: i ? "sheet.xlsx" : "report.docx",
          content: new Blob([Uint8Array.from(atob(b), (s) => s.charCodeAt(0))]),
        })),
      });
    }, files);
    await page.getByText("test-document").waitFor();
    await q("select").selectOption({ index: 1 });
    await page.getByText("test-sheet").waitFor();
    assert.equal(await q("tbody td").nth(2).textContent(), "42");
  }
  if (process.env.PDFJS_BUILD) {
    const make = await browser.newPage();
    await make.setContent(
      '<p style="break-after:page">page A</p><p>page B</p>',
    );
    const bytes = await make.pdf();
    await make.close();
    for (const file of ["pdf.mjs", "pdf.worker.mjs"])
      await page.route("**/" + file, (route) =>
        route.fulfill({
          path: process.env.PDFJS_BUILD + "/" + file,
          contentType: "text/javascript",
        }),
      );
    await page.evaluate(async (encoded) => {
      const lib = await import("/pdf.mjs");
      lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
      window.closeView();
      const content = new Blob(
        [Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0))],
        { type: "application/pdf" },
      );
      window.closeView = window.mount(document.body, {
        pdf: lib.getDocument,
        files: [{ name: "sample.pdf", kind: "pdf", content }],
      });
    }, bytes.toString("base64"));
    await q("canvas").waitFor();
    await page.getByText("下一页").click();
    await q('canvas[aria-label="PDF 第 2 页"]').waitFor();
    console.log("PASS PDF.js rendering and page navigation");
  }
  await page.evaluate(() => window.closeView());
  assert.deepEqual(errors, []);
  console.log(
    "PASS workspace controls, CSV, 20k rows, SQL abort, comments, persistence" +
      (process.env.DOCX && process.env.XLSX ? ", DOCX/XLSX" : ""),
  );
} finally {
  server.close();
  await browser.close();
}
