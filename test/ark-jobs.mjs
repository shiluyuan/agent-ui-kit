// Run from a built UI Kit with an installed Ark checkout and a Linux kernel binary.
import assert from "node:assert/strict";
import { randomUUID, randomInt } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { projectArk } from "../examples/ark-events.mjs";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";

const kernel = resolve(
  process.env.KERNEL_REPO ??
    fileURLToPath(new URL("../../agent-kernel", import.meta.url)),
);
const { createKernelClient } = await import(
  pathToFileURL(join(kernel, "bindings/node/index.mjs"))
);
const { createApp } = await import(
  pathToFileURL(join(resolve(process.env.ARK_REPO), "apps/api/src/app.ts"))
);
const dir = await mkdtemp(join(tmpdir(), "ark-kernel-jobs-"));
const config = join(dir, "kernel.json");
const db = new DatabaseSync(join(dir, "journal.db"));
const journal = openJournal(db);
const sessionId = "integration",
  token = randomUUID(),
  workers = new Map();
const live = process.env.KERNEL_E2E_CONFIG;
const left = randomInt(100, 500),
  right = randomInt(100, 500);
const survivorPrompt = live
  ? "Compute " + left + "+" + right + ". Return only the number. Use no tools."
  : "permissions";
const expected = live ? String(left + right) : "a=yes,b=no";
let releaseDelivery;
const reloaded = new Promise((resolve) => {
  releaseDelivery = resolve;
});
let app,
  host,
  browser,
  cursor = 0;
try {
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { project: dir },
      policies: {
        default: {
          workspaces: ["project"],
          backends: ["acp-v1"],
          capabilities: ["stream", "approval"],
        },
      },
      backends: {
        "acp-v1": {
          command: process.execPath,
          args: [join(kernel, "test/fixtures/acp-peer.mjs")],
        },
      },
      timeoutSeconds: 60,
    }),
  );
  const core = {
    kind: "kernel-acp",
    health: async () => ({ available: true, detail: "ACP fixture" }),
    async execute(req) {
      const runId = randomUUID();
      const useModel = Boolean(live && req.input === survivorPrompt);
      let text = "";
      const worker = await createKernelClient({
        binary:
          process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel"),
        config: useModel ? resolve(live) : config,
        commitEvent(e) {
          journal.commitFact(e);
          if (e.type === "run.input_accepted") req.onAccepted?.();
          if (e.type === "message.completed") text = e.data.text;
          host.flush();
        },
      });
      workers.set(runId, worker);
      const cancel = () => {
        void worker.cancel().catch(() => {});
      };
      try {
        await worker.start({
          executionId: runId,
          epoch: "1",
          sessionId,
          runId,
          backend: useModel
            ? process.env.KERNEL_E2E_AGENT_REF
              ? "bridge-v1"
              : "codex"
            : "acp-v1",
          ...(useModel && process.env.KERNEL_E2E_AGENT_REF
            ? { agentRef: process.env.KERNEL_E2E_AGENT_REF }
            : {}),
          model: useModel ? process.env.KERNEL_MODEL : undefined,
          input: req.input,
          workspaceRef: "project",
          policyRef: "default",
          requiredCapabilities: useModel ? ["stream"] : ["approval"],
        });
        req.signal.addEventListener("abort", cancel, { once: true });
        if (req.signal.aborted) cancel();
        const end = await worker.completion;
        assert.equal(end.data.cleanup, "confirmed");
        if (end.data.outcome !== "succeeded") throw Error(end.data.outcome);
        // Hold host delivery so a fast live response still exercises reload before delivery.
        if (useModel) await reloaded;
        return { text };
      } finally {
        req.signal.removeEventListener("abort", cancel);
        try {
          await worker.close();
        } finally {
          workers.delete(runId);
        }
      }
    },
  };
  app = await createApp({
    core,
    dataDir: dir,
    accessToken: token,
    jobConcurrency: 2,
  });
  host = await openBrowserHost({
    journal,
    sessionId,
    workers,
    app: "test/interop-app.jsx",
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const tab = await browser.newPage();
  const errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(host.url);
  async function api(method, url, payload, status = 200) {
    const reply = await app.inject({
      method,
      url,
      payload,
      headers: { authorization: "Bearer " + token },
    });
    assert.equal(reply.statusCode, status, reply.body);
    return reply.json();
  }
  async function syncOutbox() {
    for (const row of await app.ark.store.events(cursor)) {
      assert.equal(row.id, cursor + 1);
      const job = row.data.job,
        msg = row.data.message;
      if (
        (job?.conversationId ??
          msg?.conversationId ??
          row.data.artifact?.conversationId) === "welcome"
      ) {
        for (const draft of projectArk(row.type, row.data, {
          runId: null,
          sourceSequence: row.id,
        }))
          journal.publish(sessionId, draft);
      }
      cursor = row.id;
    }
    host.flush();
  }
  const makeJob = (prompt, title) =>
    api(
      "POST",
      "/api/jobs",
      {
        conversationId: "welcome",
        botId: "nova",
        prompt,
        title,
        clientInputId: title,
      },
      202,
    );
  const [a, b] = await Promise.all([
    makeJob("wait", "Stop this task"),
    makeJob(survivorPrompt, "Continue this task"),
  ]);
  assert.notEqual(a.id, b.id);
  async function waitForJobs(aStatus, bStatus) {
    const deadline = Date.now() + (live ? 100000 : 15000);
    while (Date.now() < deadline) {
      const jobs = await api("GET", "/api/jobs");
      await syncOutbox();
      if (
        jobs.find((j) => j.id === a.id)?.status === aStatus &&
        jobs.find((j) => j.id === b.id)?.status === bStatus
      )
        return;
      await sleep(20);
    }
    assert.fail("Ark jobs did not reach " + [aStatus, bStatus].join("/"));
  }
  const card = (title, status) =>
    tab
      .locator("section.auk-card")
      .filter({ has: tab.locator("small[data-status]") })
      .filter({ has: tab.getByText(title, { exact: true }) })
      .locator('[data-status="' + status + '"]');
  const approval = (title) =>
    tab.locator('[data-kind="approval"]').filter({
      has: tab.locator("strong", { hasText: new RegExp("^" + title + "$") }),
    });
  await waitForJobs("running", "running");
  await card(a.title, "running").waitFor();
  await card(b.title, "running").waitFor();
  if (!live) await approval("b").waitFor();
  await api("POST", "/api/jobs/" + a.id + "/cancel");
  await waitForJobs("cancelled", "running");
  assert.equal((await makeJob("wait", a.title)).id, a.id);
  await tab.reload();
  await card(a.title, "cancelled").waitFor();
  await card(b.title, "running").waitFor();
  for (const job of [a, b]) {
    const message = tab
      .locator("article")
      .filter({ hasText: "已接收「" + job.title + "」" });
    assert.equal(
      await message.evaluate(
        (el) => el.nextElementSibling?.querySelector("strong")?.textContent,
      ),
      job.title,
    );
  }
  releaseDelivery();
  if (!live) await approval("b").getByRole("button", { name: "Deny" }).click();
  if (!live) await approval("a").getByRole("button", { name: "Allow" }).click();
  await waitForJobs("cancelled", "succeeded");
  await card(b.title, "succeeded").waitFor();
  const snap = await api("GET", "/api/snapshot");
  const files = snap.artifacts.filter((file) => file.jobId === b.id);
  assert.equal(files.length, 1);
  assert.equal(snap.artifacts.filter((file) => file.jobId === a.id).length, 0);
  const [version] = await app.ark.database.query(
    "SELECT content FROM artifact_versions WHERE artifact_id=$1",
    [files[0].id],
  );
  assert.equal(version.content.trim(), expected);
  const artifactCard = tab
    .locator("div.auk-card")
    .filter({ has: tab.getByText(files[0].name, { exact: true }) });
  await artifactCard.getByText("text/markdown · v1", { exact: true }).waitFor();
  await tab.reload();
  await artifactCard.getByText("text/markdown · v1", { exact: true }).waitFor();
  assert.equal(await artifactCard.count(), 1);
  assert.equal(
    await tab
      .locator("section.auk-card")
      .filter({ has: tab.locator("small[data-status]") })
      .count(),
    2,
  );
  const terminal = db
    .prepare("SELECT frame FROM runtime_facts")
    .all()
    .map((x) => JSON.parse(x.frame))
    .filter((f) => f.type === "run.closed");
  assert.deepEqual(terminal.map((f) => [f.data.outcome, f.data.cleanup]).sort(), [
    ["cancelled", "confirmed"],
    ["succeeded", "confirmed"],
  ]);
  assert.deepEqual(errors, []);
  console.log(
    "Passed Ark HTTP jobs, cancellation, cards after reload, one artifact and two confirmed cleanups (" +
      (live ? process.env.KERNEL_MODEL : "ACP permissions") +
      ").",
  );
} finally {
  releaseDelivery();
  await browser?.close();
  await app?.close();
  await host?.close();
  db.close();
  await rm(dir, { recursive: true, force: true });
}
