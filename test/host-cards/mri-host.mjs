import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { projectMriEvent } from "@shiluyuan/agent-ui-kit/adapters/mri";
import { writeWithModel } from "./mri-model.mjs";

export async function mriHost(root, dir, publish) {
  const load = (p) => import(pathToFileURL(join(root, p)));
  const require = createRequire(join(root, "package.json"));
  const { Store } = await load("server/db/store.ts"),
    { MriTools } = await load("server/tools/index.ts");
  const { codexEvents } = await load("server/agent/events/codex.ts");
  const { registerArtifactsRoutes } = await load("server/artifacts/routes.ts");
  const schema = "kit_" + randomUUID().replaceAll("-", ""),
    projectId = randomUUID(),
    sessionId = randomUUID(),
    turnId = randomUUID();
  const store = await Store.open(
      dir,
      process.env.MRI_TEST_DATABASE_URL,
      schema,
    ),
    app = require("fastify")({ logger: false });
  const close = async () => {
    try {
      await app.close();
      await store.query("DROP SCHEMA " + schema + " CASCADE");
    } finally {
      await store.close();
    }
  };
  try {
    await store.save("project", projectId, "", { id: projectId });
    await store.save("chat-session", sessionId, projectId, {
      id: sessionId,
      folder: null,
    });
    await store.append(
      projectId,
      "turn.user",
      { turn: turnId, text: "Preview test files", agent: "codex" },
      sessionId,
    );
    const workspace = { store };
    const tools = new MriTools(workspace);
    registerArtifactsRoutes({
      app,
      workspace,
      s: store,
      p: "/api/projects/:project",
      project: async (p) => {
        assert.equal(p.project, projectId);
        return projectId;
      },
      resource: (p) => p.id,
    });
    await app.ready();
    const summary = "Review " + randomUUID();
    const stream = codexEvents({
      signal: new AbortController().signal,
      event: (e) =>
        store.append(projectId, e.kind, { ...e.data, turn: turnId }, sessionId),
    });
    try {
      stream.handle("item/reasoning/summaryTextDelta", {
        itemId: "summary",
        delta: "Working",
      });
      stream.handle("item/completed", {
        item: {
          type: "reasoning",
          id: "summary",
          summary: [{ type: "summary_text", text: summary }],
        },
      });
      await stream.drain();
    } finally {
      stream.close();
    }
    const records = [];
    for (const width of [61, 93]) {
      const text =
        '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        width +
        '" height="44"><rect width="100%" height="100%" fill="#345678"/></svg>';
      const args = {
        title: "Calibration " + width,
        files: [{ name: "calibration.svg", content: text }],
      };
      const handle = (input, runtimeCall) =>
        tools.handle(
          projectId,
          turnId,
          "write_artifact",
          input,
          [],
          sessionId,
          undefined,
          { runtimeCall },
        );
      const result = process.env.KERNEL_E2E_CONFIG
        ? await writeWithModel(dir, args, handle)
        : await handle(args, "call-" + width);
      assert.ok(!result.isError, JSON.stringify(result.content));
      const { artifact: id } = JSON.parse(result.content[0].text);
      const item = await store.get("artifact", id, projectId);
      records.push({
        id,
        version: 1,
        title: item.title,
        item,
        width,
        hash: createHash("sha256").update(text).digest("hex"),
      });
    }
    const { rows } = await store.query(
      "SELECT project,session,kind,data FROM events WHERE project=$1 AND (session=$2 OR kind='artifact.published') ORDER BY id",
      [projectId, sessionId],
    );
    for (const row of rows)
      for (const draft of projectMriEvent(row, {
        projectId,
        sessionId,
        turnId,
        runId: turnId,
        includeToolDetails: true,
      }))
        publish(draft);
    assert.notEqual(records[0].id, records[1].id);
    return {
      app,
      records,
      summary,
      viewer: "web/features/artifacts/ArtifactWorkspace.tsx",
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}
