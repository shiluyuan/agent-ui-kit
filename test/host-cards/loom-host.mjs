import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  projectLoomArtifact,
  projectLoomTool,
} from "@shiluyuan/agent-ui-kit/adapters/loom";

export async function loomHost(root, dir, publish) {
  const load = (p) => import(pathToFileURL(join(root, p)));
  const require = createRequire(join(root, "package.json"));
  const { openDatabase, migrate } = await load(
    "packages/database/src/index.ts",
  );
  const { Store } = await load("packages/core/src/records/store.ts");
  const { bootstrap, demoAdmin: actor } = await load(
    "packages/core/src/records/seed.ts",
  );
  const { persistFiles } = await load("packages/core/src/artifacts/files.ts");
  const { registerArtifacts } = await load(
    "apps/api/src/modules/artifacts/routes.ts",
  );
  const db = await openDatabase("memory"),
    app = require("fastify")({ logger: false });
  try {
    await migrate(db);
    const store = new Store(db);
    await bootstrap(store, { password: randomUUID(), demo: false });
    const task = await store.create(
      actor,
      "task",
      { title: "Card preview" },
      { internal: true },
    );
    app.addHook("onRequest", async (req) => {
      req.actor = actor;
    });
    registerArtifacts({
      app,
      store,
      db,
      config: { publicUrl: "http://localhost" },
    });
    await app.ready();
    const records = [];
    const runId = randomUUID(),
      organizationId = actor.organizationId;
    const markers = [randomUUID(), randomUUID()];
    async function deliver(html) {
      const files = [
        { name: "review.html", base64: Buffer.from(html).toString("base64") },
      ];
      const [record] = await db.transaction((tx) =>
        persistFiles(store, actor, files, { taskId: task.id, runId }, tx),
      );
      records.push(record);
      for (const draft of projectLoomArtifact(record, {
        runId,
        organizationId,
      }))
        publish(draft);
    }
    await deliver("<h1>" + markers[0] + "</h1>");
    if (process.env.LOOM_KERNEL_MODEL) {
      const kernel = resolve(process.env.KERNEL_REPO ?? "../agent-kernel");
      const { createKernelClient } = await import(
        pathToFileURL(join(kernel, "bindings/node/index.mjs"))
      );
      const expected = "<h1>" + markers[1] + "</h1>";
      let finalText;
      const worker = await createKernelClient({
        binary:
          process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel"),
        config: process.env.KERNEL_E2E_CONFIG,
        commitEvent(event) {
          if (event.type === "message.completed") finalText = event.data.text;
        },
      });
      try {
        await worker.start({
          executionId: runId,
          runId,
          sessionId: "cards",
          epoch: "1",
          policyRef: "default",
          workspaceRef: "project",
          backend: "codex",
          model: process.env.LOOM_KERNEL_MODEL,
          requiredCapabilities: [],
          input:
            "Return exactly the following HTML, with no fence or additional text. Use no tools. " +
            expected,
        });
        assert.equal((await worker.completion).data.outcome, "succeeded");
        assert.equal(finalText?.trim(), expected);
        await deliver(finalText.trim());
      } finally {
        await worker.close();
      }
    } else if (process.env.LOOM_LIVE_MODEL) {
      process.env.CODEX_BIN ??= join(root, "node_modules/.bin/codex");
      const version = execFileSync(process.env.CODEX_BIN, ["--version"], {
        encoding: "utf8",
        timeout: 5000,
      }).trim();
      console.log(
        "Loom live preview using",
        version,
        "and",
        process.env.LOOM_LIVE_MODEL,
      );
      const { codex } = await load("packages/runtime/src/adapters/codex.ts");
      const { Journal } = await load("apps/daemon/src/journal.ts");
      const journal = new Journal(join(dir, "loom.db"));
      try {
        const expected = "<h1>" + markers[1] + "</h1>";
        const reply = await codex(
          {
            engine: "codex",
            prompt:
              "Return exactly the following HTML with no fence or additional text: " +
              expected,
            instructions: "Return only the HTML requested. Use no tools.",
            model: process.env.LOOM_LIVE_MODEL,
            workspace: dir,
            allowDemo: false,
            signal: AbortSignal.timeout(90000),
          },
          async (type, payload) => journal.event(runId, type, payload),
        );
        assert.equal(reply.output.trim(), expected);
        for (const row of journal.events())
          for (const draft of projectLoomTool(
            row.type,
            JSON.parse(row.payload),
            { runId },
          ))
            publish(draft);
        await deliver(reply.output.trim());
      } finally {
        journal.close();
      }
    } else await deliver("<h1>" + markers[1] + "</h1>");
    assert.equal(records[0].id, records[1].id);
    assert.deepEqual(
      records.map((r) => r.version),
      [1, 2],
    );
    return {
      app,
      records: records.map((r, i) => ({
        id: r.id,
        version: r.version,
        title: r.data.name,
        marker: markers[i],
      })),
      viewer: "apps/web/src/features/artifacts/viewers/HTMLViewer.tsx",
      close: async () => {
        await app.close();
        await db.close();
      },
    };
  } catch (e) {
    await app.close();
    await db.close();
    throw e;
  }
}
