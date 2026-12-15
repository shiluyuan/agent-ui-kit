import assert from "node:assert/strict";
import { openBrowserHost } from "./browser-host.mjs";

export async function verifyVueControls(browser) {
  const host = await openBrowserHost({ app: "test/vue-controls-app.mjs" });
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  try {
    await tab.goto(host.url);
    const input = tab.getByRole("textbox", { name: "消息" });
    const button = (name) => tab.getByRole("button", { name, exact: true });
    const intents = () => tab.evaluate(() => window.intents);
    await input.fill("你好");
    await input.dispatchEvent("compositionstart");
    await input.press("Enter");
    await input.dispatchEvent("compositionend");
    await input.press("Shift+Enter");
    assert.deepEqual(await intents(), []);
    await button("添加上下文").click();
    assert.equal(await tab.locator("form li").count(), 1);
    await input.press("Enter");
    await tab.getByText("Connection interrupted", { exact: true }).waitFor();
    assert.equal((await input.inputValue()).trim(), "你好");
    await button("发送").click();
    await tab.waitForFunction(() => window.drafts.at(-1)?.text === "");
    const [first, retry] = await intents();
    assert.deepEqual(first, retry);
    assert.ok(first.clientRequestId);
    assert.deepEqual(first.attachments, [
      { resourceId: "file", label: "Context" },
    ]);
    assert.equal(await tab.locator("form li").count(), 0);
    await button("停止").click();
    await tab.getByRole("alert").waitFor();
    await button("停止").click();
    const calls = await intents();
    assert.equal(calls.length, 4);
    assert.equal(calls[2].runId, "run");
    assert.deepEqual(calls[2], calls[3]);
    await button("Switch").click();
    await button("添加上下文").click();
    await tab.waitForFunction(() => !!window.resolvePicker);
    await button("Switch").click();
    await input.fill("A new draft");
    await tab.evaluate(() => window.resolvePicker());
    assert.equal(await tab.locator("form li").count(), 0);
    assert.equal(await input.inputValue(), "A new draft");
    assert.deepEqual(await tab.evaluate(() => window.drafts.at(-1)), {
      sessionId: "a",
      text: "A new draft",
    });
    assert.deepEqual(errors, []);
    console.log(
      "PASS Vue IME, attachments, retries, draft isolation and cancel receipts",
    );
  } finally {
    await tab.close();
    await host.close();
  }
}
