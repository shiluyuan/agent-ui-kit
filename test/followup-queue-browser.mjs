import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

// Use public package exports and the built stylesheet. The in-memory host
// commits sends before losing their receipts. Only check() can recover them.
const fixture = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h } from "vue";
import { AgentUI as ReactUI, FollowupQueue as ReactQueue } from "@shiluyuan/agent-ui-kit/react";
import { AgentUI as VueUI, FollowupQueue as VueQueue } from "@shiluyuan/agent-ui-kit/vue";
import { createFollowupQueue, planFollowupCommand } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

let snapshot = {
  sessionId: "session", queueId: "queue", revision: 1, paused: false, complete: true,
  items: ["First", "Second", "Third", "Long" + "x".repeat(200)].map((text, i) => ({
    id: String(i + 1), text, workspaceRef: "ws", model: "m",
    attachmentScope: "grant", batchKey: "group",
  })),
};
const receipts = new Map();
const log = window.log = { commands: [], checks: [] };
const queue = createFollowupQueue(snapshot, {
  submit(command) {
    log.commands.push(command);
    const plan = planFollowupCommand(snapshot, command);
    if (plan.status !== "ready") throw new Error("Unexpected command");
    snapshot = plan.snapshot;
    const { sessionId, queueId, clientRequestId } = command;
    const key = { sessionId, queueId, clientRequestId };
    const receipt = { ...key, status: "applied", snapshot };
    receipts.set(clientRequestId, receipt);
    return command.type === "send" ? { ...key, status: "unconfirmed" } : receipt;
  },
  check(key) {
    log.checks.push(key);
    return receipts.get(key.clientRequestId);
  },
});
window.remoteEdit = () => {
  snapshot = {
    ...snapshot,
    revision: snapshot.revision + 1,
    items: snapshot.items.map((row, i) => i ? row : { ...row, text: "Remote edit" }),
  };
  queue.replace(snapshot);
};
const root = document.querySelector("main");
if (location.search === "?react")
  createRoot(root).render(createElement(ReactUI, null, createElement(ReactQueue, { queue })));
else
  createApp({ render: () => h(VueUI, null, { default: () => h(VueQueue, { queue }) }) }).mount(root);
`;

const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: process.cwd() },
  outdir: "test-dist",
  bundle: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const asset = (extension) => outputFiles.find((f) => f.path.endsWith(extension)).text;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // Keep a secure origin for request IDs without requiring a network service.
    await page.route("https://queue.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<!doctype html><main></main>" }),
    );
    await page.goto("https://queue.test/?" + framework);
    await page.addStyleTag({ content: asset(".css") });
    await page.addScriptTag({ content: asset(".js") });
    const rows = page.locator("ol > li");
    const button = (action, root = page) => root.locator('button[data-action="' + action + '"]');
    const fits = async () => assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
      framework + " overflowed the mobile viewport",
    );
    await rows.nth(3).waitFor();
    await fits();
    await rows.nth(2).dragTo(rows.first());
    await rows.first().getByText("Third").waitFor();
    await fits();
    await button("edit", rows.first()).click();
    const editor = page.getByRole("textbox");
    await editor.fill("Local draft");
    await page.evaluate(() => window.remoteEdit());
    await page.locator('section[data-status="conflict"]').waitFor();
    assert.equal(await editor.inputValue(), "Local draft");
    assert.equal(await button("save").isDisabled(), true);
    await button("cancel").click();
    await button("edit", rows.first()).click();
    assert.equal(await editor.inputValue(), "Remote edit");
    await editor.fill("Updated <img> 草稿");
    await fits();
    await button("save").click();
    await rows.first().getByText("Updated <img> 草稿").waitFor();
    assert.equal(await page.locator("img").count(), 0);
    await button("later", rows.first()).click();
    await rows.nth(1).getByText("Updated <img> 草稿").waitFor();
    await button("pause").click();
    await button("resume").waitFor();
    assert.equal(await button("send", rows.first()).isDisabled(), true);
    assert.equal(await button("batch").isDisabled(), true);
    await button("resume").click();
    await button("withdraw", rows.last()).click();
    await rows.nth(3).waitFor({ state: "detached" });

    // A lost receipt leaves the visible queue unchanged and blocks every
    // second send, including a different item and a batch of the same queue.
    await button("send", rows.first()).click();
    await button("check").waitFor();
    assert.equal(await rows.count(), 3);
    for (const target of [button("send", rows.last()), button("batch")]) {
      assert.equal(await target.isDisabled(), true);
      await target.evaluate((element) => element.click());
    }
    await button("check").click();
    await rows.nth(2).waitFor({ state: "detached" });
    assert.match(await rows.first().innerText(), /Updated <img> 草稿/);
    await button("batch").click();
    await button("check").click();
    await rows.first().waitFor({ state: "detached" });
    const { commands, checks } = await page.evaluate(() => window.log);
    assert.deepEqual(commands.map((c) => c.type), [
      "move", "edit", "move", "pause", "resume", "withdraw", "send", "send",
    ]);
    assert.deepEqual(commands.map((c) => c.expectedRevision), [1, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(commands.slice(-2).map((cmd) => cmd.itemIds), [["2"], ["1", "3"]]);
    assert.deepEqual(checks.map((key) => key.clientRequestId),
      commands.slice(-2).map((cmd) => cmd.clientRequestId));
    assert.equal(new Set(commands.map((cmd) => cmd.clientRequestId)).size, commands.length);
    assert.deepEqual(errors, []);
    console.log("PASS", framework, "mobile follow-ups and lost send receipts");
    await page.close();
  }
} finally {
  await browser.close();
}
