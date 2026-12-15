import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openBrowserHost } from "./browser-host.mjs";
const server = await openBrowserHost({ app: "test/history-app.jsx" });
let browser;
const p95 = (values) =>
  Math.round(
    values.toSorted((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1] * 10,
  ) / 10;
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox"],
  });
  for (const view of ["react", "vue"])
    for (const events of process.argv.includes("--extended") ? [2000, 10000, 100000] : [2000, 10000]) {
      const mount = [],
        updates = [],
        heap = [];
      for (let i = 0; i < 3; i++) {
        const page = await browser.newPage({
          viewport: { width: view === "react" ? 1280 : 360, height: 800 },
        });
        try {
          const res = await page.goto(
            server.url + "?" + view + "&pane&bench=" + events,
          );
          assert.equal(res.status(), 200);
          await page
            .getByRole("button", { name: "Archive", exact: true })
            .waitFor();
          mount.push(await page.evaluate(() => performance.now()));
          const session = await page.context().newCDPSession(page);
          const visible = page.locator(".auk-conversation > :not(button)");
          assert.equal(await visible.count(), 51);
          // Measure from appending a delta until its visible text has passed a paint opportunity.
          for (let n = 0; n < 12; n++)
            updates.push(
              await page.evaluate(
                async (token) => {
                  const before = performance.now();
                  window.stream(token);
                  const deadline = before + 5000;
                  while (
                    !document
                      .querySelector(".auk-conversation")
                      .textContent.includes(token.trim())
                  ) {
                    if (performance.now() > deadline)
                      throw Error("missing delta");
                    await new Promise(requestAnimationFrame);
                  }
                  await new Promise(requestAnimationFrame);
                  return performance.now() - before;
                },
                " step-" + n + ";",
              ),
            );
          heap.push(
            (await session.send("Runtime.getHeapUsage")).usedSize / 1024 ** 2,
          );
        } finally {
          await page.close();
        }
      }
      console.log(
        JSON.stringify({
          view,
          events,
          width: view === "react" ? 1280 : 360,
          browser: browser.version(),
          mountMedianMs: mount.toSorted((a, b) => a - b)[1],
          deltaPaintP95Ms: p95(updates),
          maxSampledJsHeapMiB: Math.ceil(Math.max(...heap)),
        }),
      );
    }
} finally {
  await browser?.close();
  await server.close();
}
