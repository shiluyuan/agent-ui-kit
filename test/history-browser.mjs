import assert from "node:assert/strict";
import { openBrowserHost } from "./browser-host.mjs";

export async function verifyHistory(browser) {
  const host = await openBrowserHost({ app: "test/history-app.jsx" });
  try {
    for (const framework of ["react", "vue"]) for (const scroller of ["page", "pane"]) {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      const errors = [];
      page.on("pageerror", err => errors.push(err.message));
      try {
        await page.goto(host.url + "?" + framework + "&" + scroller);
        const rows = page.locator(".auk-conversation > :not(button)");
        const old = page.getByRole("button", { name: "Archive" });
        const earlier = page.getByRole("button", { name: "Earlier" });
        await old.waitFor();
        assert.equal(await rows.count(), 51);
        const anchor = page.getByText("Note 1951", { exact: true });
        const y = async () => (await anchor.boundingBox()).y;
        const assertPosition = async (before, phase) => assert.ok(Math.abs(await y()-before) <= 1, framework+" "+scroller+" "+phase);
        const before = await y();
        await earlier.click();
        await page.waitForFunction(() => document.querySelector(".auk-conversation").children.length === 102);
        await assertPosition(before, "prepend");
        // Incoming records arrive while the user is reading mid-history.
        await page.evaluate(() => { for (let i = 0; i < 60; i++) window.append(); });
        await page.waitForFunction(() => document.querySelector(".auk-conversation").children.length === 162);
        await assertPosition(before, "append");
        assert.equal(await old.count(), 1);
        await page.evaluate(() => window.resolveOld());
        await old.waitFor({ state: "detached" });
        await assertPosition(before, "resolve");
        assert.equal(await rows.count(), 160);
        await page.evaluate(() => window.stream("| A | B |\n|---|---|\n"));
        await page.evaluate(() => window.stream("| x | done |"));
        await page.getByRole("cell", { name: "done" }).waitFor();
        await assertPosition(before, "stream");
        assert.deepEqual(errors, []);
      } finally { await page.close(); }
    }
    console.log("PASS 2,000-entry Ark/Loom replay, 50-row pages, reading position, pending approvals and streaming GFM in both bindings");
  } finally { await host.close(); }
}
