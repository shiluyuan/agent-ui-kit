// Exercise the host tool through a real Kernel callback in an isolated test worker.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

export async function writeWithModel(dir, args, handle) {
  const kernel = resolve(process.env.KERNEL_REPO ?? "../agent-kernel");
  const { createKernelClient } = await import(
    pathToFileURL(join(kernel, "bindings/node/index.mjs"))
  );
  const config = JSON.parse(
    await readFile(process.env.KERNEL_E2E_CONFIG, "utf8"),
  );
  config.workspaces = { project: dir };
  config.policies = {
    default: {
      workspaces: ["project"],
      backends: ["codex"],
      capabilities: ["stream", "callback-tools"],
      tools: {
        write_artifact: {
          description:
            "Write a named text artifact into the active MRI session",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["title", "files"],
            properties: {
              title: { type: "string" },
              files: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["name", "content"],
                  properties: {
                    name: { type: "string" },
                    content: { type: "string" },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  const path = join(dir, "model-test.json");
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  let calls = 0,
    result;
  const executionId = randomUUID();
  const worker = await createKernelClient({
    config: path,
    binary:
      process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel"),
    commitEvent: () => {},
    async invokeTool(req) {
      assert.equal(req.tool, "write_artifact");
      assert.deepEqual(req.input, args);
      assert.equal(++calls, 1);
      result = await handle(req.input, req.operationId);
      assert.ok(!result.isError);
      return { status: "succeeded", output: result.content[0].text };
    },
  });
  try {
    await worker.start({
      backend: "codex",
      policyRef: "default",
      workspaceRef: "project",
      model: process.env.KERNEL_MODEL,
      runId: executionId,
      executionId,
      epoch: "1",
      sessionId: "mri",
      requiredCapabilities: ["callback-tools"],
      tools: [{ name: "write_artifact", transport: "callback" }],
      input:
        "Call write_artifact exactly once with the following JSON values verbatim. After success say done. " +
        JSON.stringify(args),
    });
    assert.equal((await worker.completion).data.outcome, "succeeded");
    assert.equal(calls, 1);
    return result;
  } finally {
    await worker.close();
  }
}
