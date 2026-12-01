// Run against two real Rust workers and independent ACP peers with colliding request IDs.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const kernel = resolve(
  process.env.KERNEL_REPO ?? join(root, "../agent-kernel"),
);
const { createKernelClient } = await import(
  pathToFileURL(join(kernel, "bindings/node/index.mjs"))
);
const binary = resolve(
  process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel"),
);
const dir = await mkdtemp(join(tmpdir(), "vue-group-"));
const db = new DatabaseSync(join(dir, "journal.sqlite")),
  journal = openJournal(db),
  workers = new Map();
const config = join(dir, "acp.json"),
  sessionId = "group",
  live = process.env.KERNEL_GROUP_LIVE_CONFIG;
let host, browser;
async function start(id, input, parentRunId) {
  const useModel = !!(parentRunId && live);
  const worker = await createKernelClient({
    binary,
    config: useModel ? resolve(live) : config,
    commitEvent(fact) {
      journal.commitFact(fact);
      host.flush();
    },
  });
  workers.set(id, worker);
  journal.publish(sessionId, {
    type: "run.started",
    runId: id,
    data: { label: id, ...(parentRunId ? { parentRunId } : {}) },
  });
  host.flush();
  await worker.start({
    executionId: id,
    epoch: "1",
    sessionId,
    runId: id,
    backend: useModel ? "codex" : "acp-v1",
    workspaceRef: "project",
    policyRef: "default",
    input,
    ...(useModel ? { model: process.env.KERNEL_MODEL } : {}),
    requiredCapabilities: parentRunId ? [] : ["approval"],
  });
  return worker;
}
try {
  await writeFile(
    config,
    JSON.stringify({
      backends: {
        "acp-v1": {
          command: process.execPath,
          args: [join(kernel, "test/fixtures/acp-peer.mjs")],
        },
      },
      policies: {
        default: {
          workspaces: ["project"],
          backends: ["acp-v1"],
          capabilities: ["stream", "approval"],
        },
      },
      workspaces: { project: dir },
      timeoutSeconds: 80,
    }),
  );
  host = await openBrowserHost({
    journal,
    workers,
    sessionId,
    app: "test/vue-group-app.mjs",
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const tab = await browser.newPage(),
    errors = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.goto(host.url);
  assert.equal(
    await tab.locator(".auk").evaluate((e) => getComputedStyle(e).fontSize),
    "16px",
  );
  const ids = ["reviewer", "author"];
  const runs = await Promise.all(ids.map((id) => start(id, "permissions")));
  const region = (id) => tab.getByRole("region", { name: id, exact: true });
  const card = (id, name) =>
    region(id).getByRole("region", { name, exact: true });
  for (const id of ids)
    for (const item of ["a", "b"])
      await card(id, item)
        .getByRole("button", { name: "Allow", exact: true })
        .waitFor();
  // Commit one choice; the other bot uses the same native IDs and must remain pending.
  const attempts = [];
  await tab.route("**/decision", async (route) => {
    const body = route.request().postDataJSON();
    attempts.push(body);
    if (attempts.length === 1)
      await route.fulfill({ status: 503, body: "retry" });
    else await route.continue();
  });
  const allow = card("reviewer", "a").getByRole("button", {
    name: "Allow",
    exact: true,
  });
  await allow.click();
  await card("reviewer", "a").getByRole("alert").waitFor();
  await allow.click();
  await card("reviewer", "a")
    .getByRole("status")
    .getByText("Allow", { exact: true })
    .waitFor();
  await tab.reload();
  await card("reviewer", "a")
    .getByRole("status")
    .getByText("Allow", { exact: true })
    .waitFor();
  await card("author", "a")
    .getByRole("button", { name: "Deny", exact: true })
    .waitFor();
  const sum = [randomInt(100, 400), randomInt(10, 90)];
  const workflows = runs.map(async (worker, index) => {
    const id = ids[index],
      end = await worker.completion;
    assert.equal(end.data.outcome, "succeeded");
    assert.equal(end.data.cleanup, "confirmed");
    const approval = journal
      .snapshot(sessionId)
      .checkpoint.rows.filter(
        (r) => r.runId === id && r.type === "approval.resolved",
      );
    assert.equal(approval.length, 2);
    if (!approval.every((r) => r.data.optionId === "yes")) return;
    const child = await start(
      "publish-" + id,
      live
        ? "Compute " + sum.join("+") + ". Return only the number, no tools."
        : "publish approved review",
      id,
    );
    assert.equal((await child.completion).data.outcome, "succeeded");
  });
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  // Report asynchronous worker failures through the joined promise.
  const completed = Promise.all(workflows);
  completed.catch(() => {});
  await card("reviewer", "b")
    .getByRole("button", { name: "Allow", exact: true })
    .click();
  const answer = live
    ? String(sum[0] + sum[1])
    : "echo publish approved review";
  await region("publish-reviewer")
    .getByText(answer, { exact: true })
    .waitFor({ timeout: 90000 });
  for (const item of ["a", "b"])
    await card("author", item)
      .getByRole("button", { name: "Deny", exact: true })
      .click();
  await completed;
  assert.equal(workers.has("publish-author"), false);
  const proofFile = process.env.KERNEL_WORKTREE_PROOF;
  let renderedPatch;
  if (proofFile) {
    const proof = JSON.parse(await readFile(proofFile, "utf8"));
    assert.equal(proof.version, 1);
    journal.publish(sessionId, {
      type: "run.started",
      runId: "worktree",
      data: {},
    });
    if (proof.mode === "native")
      journal.commitFact({ ...proof.fact, sessionId, runId: "worktree" });
    else {
      assert.equal(proof.mode, "host-tool");
      journal.publish(sessionId, {
        type: "diff.updated",
        runId: "worktree",
        data: {
          changeId: "host-verified",
          path: proof.path,
          patch: proof.gitPatch,
          truncated: false,
        },
      });
    }
    renderedPatch =
      proof.mode === "native" ? proof.fact.data.patch : proof.gitPatch;
    const changedLines = (p) =>
      p.split("\n").filter((line) => /^[+-](?![+-]{2})/.test(line));
    assert.deepEqual(changedLines(renderedPatch), changedLines(proof.gitPatch));
    assert.deepEqual(changedLines(proof.gitPatch), [
      "-" + proof.before.trimEnd(),
      "+" + proof.after.trimEnd(),
    ]);
    host.flush();
    assert.equal(
      await region("worktree").locator("pre").textContent(),
      renderedPatch,
    );
  }
  await tab.reload();
  for (const [id, reply] of [
    ["reviewer", "a=yes,b=yes"],
    ["author", "a=no,b=no"],
    ["publish-reviewer", answer],
  ])
    await region(id).getByText(reply, { exact: true }).waitFor();
  if (proofFile)
    assert.equal(
      await region("worktree").locator("pre").textContent(),
      renderedPatch,
    );
  assert.deepEqual(errors, []);
  console.log(
    "PASS Vue group: four approvals, two isolated ACP workers, only the approved branch continued, reload restored all outcomes",
    live ? "(live model)" : "(ACP peer)",
    proofFile ? "and verified worktree diff" : "",
  );
} finally {
  await browser?.close();
  await host?.close();
  await Promise.allSettled([...workers.values()].map((w) => w.close()));
  db.close();
  await rm(dir, { recursive: true, force: true });
}
