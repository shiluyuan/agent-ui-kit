// Install each release in an independent consumer. Both reopen the same durable host DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const [oldFile, newFile] = process.argv.slice(2);
if (!newFile)
  throw Error("Usage: node test/upgrade.mjs PREVIOUS.tgz CURRENT.tgz");
const root = await mkdtemp(join(tmpdir(), "ui-upgrade-"));
async function install(file, name) {
  const cwd = join(root, name);
  await mkdir(cwd);
  await writeFile(join(cwd, "package.json"), JSON.stringify({ private: true }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", resolve(file)], {
    cwd,
    stdio: "inherit",
  });
  const dir = join(cwd, "node_modules/@shiluyuan/agent-ui-kit");
  const { openJournal } = await import(
    pathToFileURL(join(dir, "examples/sqlite-host.mjs"))
  );
  const { restoreCheckpoint } = await import(
    pathToFileURL(join(dir, "dist/core/index.js"))
  );
  return { openJournal, restoreCheckpoint };
}
try {
  const old = await install(oldFile, "previous"),
    current = await install(newFile, "current");
  const session = "s",
    runId = "r";
  for (const [index, kit] of [old, current, old].entries()) {
    const db = new DatabaseSync(join(root, "host.sqlite"));
    try {
      const journal = kit.openJournal(db);
      const publish = (type, data) =>
        journal.publish(session, { runId, type, data });
      const approval = () =>
        [
          ...kit
            .restoreCheckpoint(session, journal.snapshot(session).checkpoint)
            .entries.values(),
        ].find((e) => e.kind === "approval");
      if (index === 0) {
        publish("run.started", {});
        publish("approval.requested", {
          requestId: "review",
          title: "Review?",
          options: [
            { id: "yes", label: "Yes", effect: "allow", scope: "once" },
          ],
        });
        assert.equal(approval().status, "pending");
      } else if (index === 1) {
        assert.equal(approval().status, "pending");
        publish("approval.resolved", { requestId: "review", optionId: "yes" });
      } else assert.equal(approval().status, "resolved");
      const result = journal.applyTool(
        session,
        { operationId: "one-write" },
        () => {
          assert.equal(index, 0, "replayed operation executed twice");
          return { status: "succeeded", output: "saved" };
        },
      );
      assert.equal(result.output, "saved");
      assert.equal(
        db.prepare("SELECT count(*) AS n FROM tool_receipts").get().n,
        1,
      );
      journal.snapshot(session);
    } finally {
      db.close();
    }
  }
  console.log(
    "PASS previous → current → previous, durable approval, checkpoint and tool receipt",
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
