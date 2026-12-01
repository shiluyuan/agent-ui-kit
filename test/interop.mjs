// Optional two-repository integration. Runs a Rust worker and a real Chromium browser.
import assert from "node:assert/strict";
import { openBrowserHost } from "./browser-host.mjs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { projectArk } from "../examples/ark-events.mjs";
import { openJournal } from "../examples/sqlite-host.mjs";
const kit = fileURLToPath(new URL("../", import.meta.url)),
  kernel = resolve(process.env.KERNEL_REPO ?? join(kit, "../agent-kernel"));
const { createKernelClient } = await import(
  pathToFileURL(join(kernel, "bindings/node/index.mjs"))
);
const tmp = await mkdtemp(join(tmpdir(), "kernel-ui-")),
  live = process.env.KERNEL_E2E_CONFIG;
const db = new DatabaseSync(join(tmp, "host.db"));
let worker, browser, host;
try {
  const journal = openJournal(db);
  const put = (draft) => journal.publish("integration", draft);
  put({ runId: "r", type: "run.started", data: {} });
  function commitEvent(e) {
    journal.commitFact(e);
    host?.flush();
  }
  const cfg = live ? resolve(live) : join(tmp, "config.json");
  if (!live)
    await writeFile(
      cfg,
      JSON.stringify({
        workspaces: { project: tmp },
        policies: {
          default: {
            backends: ["acp-v1"],
            workspaces: ["project"],
            capabilities: ["approval", "stream"],
          },
        },
        backends: {
          "acp-v1": {
            command: process.execPath,
            args: [join(kernel, "test/fixtures/acp-peer.mjs")],
          },
        },
        timeoutSeconds: 30,
      }),
    );
  worker = await createKernelClient({
    binary: resolve(
      process.env.KERNEL_BIN ?? join(kernel, "target/debug/agent-kernel"),
    ),
    config: cfg,
    commitEvent,
  });
  host = await openBrowserHost({
    journal,
    sessionId: "integration",
    workers: new Map([["r", worker]]),
    app: "test/interop-app.jsx",
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  if (!live) {
    // Deny only the stream handshake. History and the saved cursor stay readable.
    let deny = 401;
    const requests = [];
    await tab.route("**/stream?**", async (route) => {
      requests.push(new URL(route.request().url()).searchParams.get("after"));
      if (deny) await route.fulfill({ status: deny, body: "" });
      else await route.continue();
    });
    await tab.goto(host.url);
    await tab.getByText("Sign in to resume this conversation.").waitFor();
    assert.equal(requests.length, 1);
    deny = 403;
    await tab.getByRole("button", { name: "Resume conversation" }).click();
    await tab
      .getByText("You do not have access to this conversation.")
      .waitFor();
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal(requests.length, 2);
    assert.equal(requests[0], requests[1]);
    deny = 0;
    await tab.getByRole("button", { name: "Resume conversation" }).click();
    await tab
      .getByRole("button", { name: "Resume conversation" })
      .waitFor({ state: "hidden" });
    await tab.unroute("**/stream?**");
  } else {
    await tab.goto(host.url);
  }
  await worker.start({
    executionId: "one",
    epoch: "first",
    sessionId: "integration",
    runId: "r",
    backend: live ? "codex" : "acp-v1",
    input: live
      ? "Compute 19+23 and return only the number. Use no tools."
      : "permissions",
    requiredCapabilities: live ? [] : ["approval"],
    workspaceRef: "project",
    policyRef: "default",
    model: live ? process.env.KERNEL_MODEL : undefined,
  });
  if (!live) {
    const a = tab
        .locator('[data-kind="approval"]')
        .filter({ has: tab.locator("strong", { hasText: /^a$/ }) }),
      b = tab
        .locator('[data-kind="approval"]')
        .filter({ has: tab.locator("strong", { hasText: /^b$/ }) });
    await b.getByRole("button", { name: "Deny" }).click();
    await a.getByRole("button", { name: "Allow" }).click();
  }
  function publishArk(type, payload, runOutcome) {
    for (const draft of projectArk(type, payload, {
      runId: "bot-c",
      runOutcome,
    }))
      put(draft);
    host?.flush();
  }
  const arkRow = tab
    .getByRole("navigation")
    .getByRole("listitem")
    .filter({ hasText: "Third bot" });
  const end = await worker.completion;
  assert.equal(end.data.outcome, "succeeded", String(end.data.reason));
  const answer = live ? "42" : "a=yes,b=no";
  await tab.getByText(answer, { exact: true }).waitFor();
  if (!live) {
    put({
      runId: null,
      type: "message.completed",
      data: { messageId: "shared", role: "user", text: "Run two tasks" },
    });
    for (const taskId of ["A", "B"])
      put({
        runId: "r",
        type: "task.linked",
        data: {
          taskId,
          title: "Task " + taskId,
          status: "queued",
          revision: 1,
          requestedRevision: 1,
          appliedRevision: 0,
          originRunId: "r",
          originMessageId: "shared",
        },
      });
    for (const [taskId, status] of [
      ["A", "waiting_input"],
      ["B", "cancelling"],
    ])
      put({
        runId: null,
        type: "task.updated",
        data: { taskId, title: "Task " + taskId, status, revision: 2 },
      });
    publishArk("run.started", { botId: "Third bot" });
    publishArk("run.ended", {});
    await arkRow
      .getByText("Ended · outcome unknown", { exact: true })
      .waitFor();
    const other = { ...end, executionId: "other", runId: "r2" };
    commitEvent({
      ...other,
      runtimeSequence: "1",
      type: "diagnostic",
      data: {
        code: "claude.authentication_failed",
        severity: "error",
        message: "operator-only",
      },
    });
    commitEvent({
      ...other,
      runtimeSequence: "2",
      type: "run.closed",
      data: { outcome: "failed", cleanup: "confirmed" },
    });
    await tab
      .getByRole("alert")
      .filter({ hasText: "route permissions" })
      .waitFor();
  }
  await tab.reload();
  await tab.getByText(answer, { exact: true }).waitFor();
  if (!live) {
    await tab
      .getByRole("alert")
      .filter({ hasText: "route permissions" })
      .waitFor();
    await tab.getByText("waiting_input", { exact: true }).waitFor();
    await tab.getByText("cancelling", { exact: true }).waitFor();
    assert.equal(await tab.getByText("operator-only").count(), 0);
    await arkRow
      .getByText("Ended · outcome unknown", { exact: true })
      .waitFor();
    publishArk("run.ended", {}, "succeeded");
    await arkRow.getByText("succeeded", { exact: true }).waitFor();
    assert.equal(
      await arkRow
        .getByText("Ended · outcome unknown", { exact: true })
        .count(),
      0,
    );
  }
  assert.deepEqual(errors, []);
  console.log(
    "Passed " +
      (live ? "live Codex" : "ACP permissions") +
      " → Rust → SQLite → SSE → React → browser reload",
  );
} finally {
  await browser?.close();
  await host?.close();
  await worker?.close();
  db.close();
  await rm(tmp, { recursive: true, force: true });
}
