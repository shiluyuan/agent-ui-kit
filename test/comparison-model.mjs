import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function selectWithKernel(dir, catalog, records, publish) {
  const root = resolve(process.env.KERNEL_REPO);
  const { createKernelClient } = await import(
    pathToFileURL(join(root, "bindings/node/index.mjs"))
  );
  const config = JSON.parse(
    await readFile(process.env.KERNEL_E2E_CONFIG, "utf8"),
  );
  config.workspaces = { comparison: dir };
  config.policies = {
    comparison: {
      workspaces: ["comparison"],
      backends: ["codex"],
      capabilities: ["stream", "callback-tools"],
      tools: Object.fromEntries(
        catalog.tools.map(({ name, ...definition }) => [name, definition]),
      ),
    },
  };
  const path = join(dir, "kernel.json");
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  let calls = 0;
  const worker = await createKernelClient({
    binary: process.env.KERNEL_BIN,
    config: path,
    commitEvent: () => {},
    invokeTool: (req) => {
      const draft = catalog.project(req.tool, req.input, {
        runId: null,
        entityId: "versions",
        revision: 2,
        phase: "ready",
      });
      assert.equal(++calls, 1);
      publish(draft);
      return { status: "succeeded", output: "Card displayed" };
    },
  });
  try {
    await worker.start({
      executionId: "comparison",
      epoch: "1",
      runId: "r",
      sessionId: "loom",
      backend: "codex",
      workspaceRef: "comparison",
      policyRef: "comparison",
      model: process.env.KERNEL_MODEL,
      requiredCapabilities: ["callback-tools"],
      tools: catalog.tools.map((t) => ({
        name: t.name,
        transport: "callback",
      })),
      input:
        catalog.instructions +
        "\nShow the user a comparison of these two report versions using the best available presentation. Include both heading values verbatim in the change description.\n" +
        records
          .map((r) => "Version " + r.version + " heading: " + r.marker)
          .join("\n"),
    });
    assert.equal((await worker.completion).data.outcome, "succeeded");
    assert.equal(calls, 1);
  } finally {
    await worker.close();
  }
}
