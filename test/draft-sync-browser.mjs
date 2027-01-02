import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";
import { openBrowserHost } from "./browser-host.mjs";

let current = { scope: "private", revision: 0, draft: null };
let dropped = false, writes = 0;
const host = await openBrowserHost({
  app: "test/draft-sync-app.jsx",
  async handleRequest(url, req, res) {
    if (url.pathname !== "/draft") return false;
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { scope, draft, expectedRevision } = JSON.parse(raw);
      writes++;
      if (scope !== current.scope || current.revision !== expectedRevision) {
        res.writeHead(409);
        res.end();
        return true;
      }
      const revision = current.revision + 1;
      current = { scope, revision, draft };
      if (dropped) {
        dropped = false;
        // Server committed. The response fails before a receipt is received.
        // A truncated body prevents browser-level retries of a reused socket.
        res.writeHead(200, { "Content-Length": 256, "Connection": "close" });
        res.end('{"revision":');
      } else res.end(JSON.stringify({ revision, scope }));
    } else res.end(JSON.stringify(current));
    return true;
  },
});
let browser;
const errors = [];
async function open(framework, width) {
  const page = await browser.newPage({ viewport: { width, height: 720 } });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(host.url + "/?" + framework);
  const status = name => page.locator('.auk-draft-sync[data-status="' + name + '"]').waitFor();
  const press = name => page.getByRole("button", { name }).click();
  const fits = () => page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth &&
    document.querySelector(".auk-draft-sync").getBoundingClientRect().height <= 30);
  const text = page.getByRole("textbox");
  await status("synced");
  return { page, status, press, text, fits };
}
try {
const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
  browser = await chromium.launch({
    executablePath,
    args: ["--no-sandbox"],
  });
  for (const [first, second] of [["react", "vue"], ["vue", "react"]]) {
    const sender = await open(first, 1280);
    await sender.text.fill(first + " base");
    await sender.status("synced");
    const peer = await open(second, 320);
    assert.equal(await peer.text.inputValue(), first + " base");
    await peer.page.context().setOffline(true);
    await peer.status("offline");
    await peer.text.fill("手机草稿");
    await sender.text.fill("桌面草稿 <b>保留原文</b>");
    await sender.status("synced");
    await peer.page.context().setOffline(false);
    await peer.status("conflict");
    assert.equal(await peer.text.inputValue(), "手机草稿");
    assert.equal(await peer.fits(), true);
    await peer.press("核对差异");
    assert.equal(await peer.page.locator("pre").textContent(), "桌面草稿 <b>保留原文</b>");
    assert.equal(await peer.page.locator("pre b").count(), 0);
    await peer.press("使用本地版本");
    await peer.status("synced");
    await sender.press("刷新草稿");
    await sender.page.waitForFunction(() => document.querySelector("textarea").value === "手机草稿");
    const before = writes;
    dropped = true;
    await sender.text.fill("仅写一次");
    await sender.status("error");
    assert.equal(await sender.fits(), true);
    await sender.page.reload();
    await sender.status("synced");
    assert.equal(await sender.text.inputValue(), "仅写一次");
    assert.equal(writes, before + 1);
    assert.equal(current.draft, "仅写一次");
    await Promise.all([sender.page.close(), peer.page.close()]);
    console.log(first + " 1280 → " + second + " 320: offline, conflict, review, lost receipt and reload passed");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await host.close();
}
