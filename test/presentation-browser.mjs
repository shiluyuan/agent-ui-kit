import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";

const db = new DatabaseSync(":memory:");
const journal = openJournal(db),
  sessionId = "presentation";
const emit = (type, data, runId = "main") =>
  journal.publish(sessionId, { runId, type, data });
emit("run.started", {});
emit("run.started", { parentRunId: "main" }, "child");
emit(
  "approval.requested",
  {
    requestId: "p",
    title: "Allow export",
    options: [
      { id: "once", scope: "once", effect: "allow", label: "Allow once" },
    ],
  },
  "child",
);
emit("reasoning.completed", {
  messageId: "summary",
  text: "Public process note",
  visibility: "public-summary",
});
emit("tool.started", { callId: "a", name: "load table" });
emit("tool.started", { callId: "a2", name: "load table" });
emit("message.completed", {
  messageId: "final",
  role: "assistant",
  text: "Finished report",
});
const attempts = new Map();
for (const id of ["react", "vue"])
  emit(
    "interaction.requested",
    {
      requestId: id,
      title: "Question " + id,
      questions: [
        { id: "note", kind: "text", prompt: "Note", required: true },
        {
          id: "format",
          kind: "single",
          prompt: "Format",
          required: true,
          options: [{ id: "txt", label: "Text" }],
        },
        {
          id: "items",
          kind: "multiple",
          prompt: "Items",
          required: true,
          options: [
            { id: "a", label: "First" },
            { id: "b", label: "Second" },
          ],
        },
      ],
    },
    "child",
  );
let host, browser;
try {
  host = await openBrowserHost({
    journal,
    sessionId,
    app: "test/presentation-app.jsx",
    async handleRequest(url, req, res) {
      if (url.pathname !== "/answer") return false;
      let body = "";
      for await (const chunk of req) body += chunk;
      const intent = JSON.parse(body);
      assert.equal(intent.sessionId, sessionId);
      assert.equal(intent.runId, "child");
      assert.deepEqual(intent.answers, {
        note: "Keep the report",
        format: "txt",
        items: ["a", "b"],
      });
      if (!attempts.has(intent.requestId)) {
        attempts.set(intent.requestId, intent.clientRequestId);
        res.statusCode = 503;
      } else {
        assert.equal(intent.clientRequestId, attempts.get(intent.requestId));
        emit(
          "interaction.answered",
          { requestId: intent.requestId, answers: intent.answers },
          "child",
        );
        host.flush();
      }
      res.end();
      return true;
    },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  for (const framework of ["react", "vue"]) {
    const page = await browser.newPage();
    const errors = [];
    let subscriptions = 0;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (new URL(r.url()).pathname === "/stream") subscriptions++;
    });
    await page.goto(host.url + "?" + framework);
    await page.getByText("Finished report", { exact: true }).waitFor();
    await page.getByText("Allow export", { exact: true }).waitFor();
    assert.equal(await page.getByText("Public process note").count(), 0);
    emit("tool.completed", {
      callId: "a" + (framework === "react" ? "" : "2"),
      name: "load table",
      status: "succeeded",
      output: "Public tool output " + framework,
    });
    host.flush();
    await page.getByRole("button", { name: "Switch preset" }).click();
    const group = page
      .locator("summary")
      .filter({ hasText: "Process steps" })
      .first();
    await group.click();
    await page
      .getByText("Public tool output " + framework, { exact: true })
      .waitFor();
    const selector = page.getByLabel("Process", { exact: true });
    await selector.selectOption("standard");
    const note = page.getByText("Public process note", { exact: true });
    assert.equal(await note.count(), 1);
    assert.equal(await note.isVisible(), false);
    assert.equal(await page.locator(".auk-process-time").count(), 0);
    await selector.selectOption("professional");
    await note.waitFor();
    assert.equal(await page.locator("time.auk-process-time").count(), 3);
    await page.setViewportSize({ width: 320, height: 700 });
    assert.equal(await page.locator("time.auk-process-time").evaluateAll(nodes =>
      nodes.every(n => n.getBoundingClientRect().right <= innerWidth + 1)), true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await selector.selectOption("detailed");
    assert.equal(await page.locator(".auk-process-time").count(), 0);
    assert.equal(subscriptions, 1);
    await page.reload();
    await page.getByText("Allow export", { exact: true }).waitFor();
    await group.click();
    await page.getByText("Public process note", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Switch preset" }).click();
    assert.equal(await group.count(), 0);
    const form = page.getByRole("form", { name: "Question " + framework });
    await form.getByLabel("Note").fill("Keep the report");
    await form.getByLabel("Text", { exact: true }).check();
    await form.getByLabel("First").check();
    await form.getByLabel("Second").check();
    await form.getByRole("button", { name: "Submit answer" }).click();
    await form.getByRole("alert").getByText("Retry this answer").waitFor();
    await form.getByRole("button", { name: "Submit answer" }).click();
    await form.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(
    "PASS React and Vue live four-preset switching, grouped tools, child approvals, replay, one stream per mount and idempotent multi-field answers after a failed submission",
  );
} finally {
  await browser?.close();
  await host?.close();
  db.close();
}
