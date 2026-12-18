// From trusted source checkouts only. Exercise Loom's emitter independently
// of DB setup and MRI's actual history exporter. No product credentials.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import ts from "typescript";
import { projectLoomEvent } from "@shiluyuan/agent-ui-kit/adapters/loom";
import { projectArk } from "@shiluyuan/agent-ui-kit/adapters/ark";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import {
  replayEvents,
  createDesignClient,
  createAgentDesign,
  DesignRevisionConflict,
} from "@shiluyuan/agent-ui-kit/core";
const { LOOM_REPO, MRI_REPO, KERNEL_REPO, ANSWER_FILE } = process.env;
const parts = ANSWER_FILE
  ? JSON.parse(readFileSync(ANSWER_FILE, "utf8"))
  : ["4", "2"];
const answer = parts.join("");
assert.equal(answer.trim(), "42");
const scope = { organizationId: "org", taskId: "task", runId: "r" };
const time = "2026-01-01T00:00:00.000Z";
function check(drafts) {
  const state = replayEvents(
    "s",
    drafts.map((e, i) => ({
      ...e,
      id: "e" + i,
      sequence: i + 1,
      sessionId: "s",
      createdAt: time,
      version: 1,
    })),
  );
  assert.equal(state.runs.get("r").status, "succeeded");
  assert.deepEqual(
    [...state.entries.values()]
      .filter((row) => row.kind === "message" && row.role === "assistant")
      .map((row) => row.text),
    [answer],
  );
}
const source = ts.createSourceFile(
  "index.ts",
  readFileSync(join(LOOM_REPO, "packages/core/src/tasks/index.ts"), "utf8"),
  ts.ScriptTarget.Latest,
  true,
);
const emitter = source.statements
  .find((s) => ts.isClassDeclaration(s) && s.name?.text === "Tasks")
  .members.find((m) => m.name?.getText() === "emit");
const code = ts.transpileModule(
  "export class Tasks{" + emitter.getText() + "}",
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  },
).outputText;
const { Tasks } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
let sequence = 0;
const database = process.env.PGLITE_MODULE
  ? new (
      await import(pathToFileURL(resolve(process.env.PGLITE_MODULE)))
    ).PGlite()
  : undefined;
if (database)
  await database.exec(
    "CREATE TABLE events(id TEXT PRIMARY KEY,sequence BIGSERIAL,organization_id TEXT NOT NULL,task_id TEXT NOT NULL,run_id TEXT NOT NULL,type TEXT NOT NULL,payload JSONB NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW())",
  );
const sql = {
  async query(_, args) {
    if (database) {
      const result = await database.query(_, args);
      sequence++;
      return result;
    }
    const [id, organization_id, task_id, run_id, type, json] = args;
    return {
      rows: [
        {
          id,
          organization_id,
          task_id,
          run_id,
          type,
          payload: JSON.parse(json),
          sequence: ++sequence,
          created_at: time,
        },
      ],
    };
  },
};
const tasks = new Tasks(),
  drafts = [];
for (const [type, payload] of [
  ["run.started", { agentId: "agent" }],
  ...parts.map((text) => ["message.delta", { text }]),
  ["run.completed", { status: "succeeded", output: answer }],
]) {
  const event = await tasks.emit(
    scope,
    "task",
    "r",
    type,
    payload,
    sql,
    "ev" + sequence,
  );
  drafts.push(...projectLoomEvent(event, scope));
}
check(drafts);
if (database) {
  assert.equal(
    await tasks.emit(
      scope,
      "task",
      "r",
      "message.delta",
      { text: "duplicate" },
      database,
      "ev0",
    ),
    undefined,
  );
  assert.equal(
    (await database.query("SELECT * FROM events")).rows.length,
    parts.length + 2,
  );
  await database.close();
}
const { aguiEvents } = await import(
  pathToFileURL(resolve(MRI_REPO, "shared/chat/agui.ts"))
);
const rows = [
  ["turn.user", { text: "sum" }],
  ["turn.started", {}],
  ["assistant.completed", { message: "m", text: answer }],
  ["turn.done", { text: answer }],
  ["turn.idle", {}],
].map(([kind, d], i) => ({
  id: i + 1,
  time,
  kind,
  project: "p",
  data: { turn: "r", ...d },
}));
check(projectAgUiRun(aguiEvents("s", rows), { requestRunId: "r" }));
check(
  [
    ["run.started", { botId: "a" }],
    ["message.delta", { messageId: "m", content: answer, role: "assistant" }],
    [
      "message.committed",
      { message: { id: "m", role: "assistant", content: answer } },
    ],
    ["run.ended", { outcome: "succeeded" }],
  ].flatMap(([type, payload], i) =>
    projectArk(type, payload, { runId: "r", sourceSequence: i + 1 }),
  ),
);
const { openPreferenceStore, createPreferenceHandler } = await import(
  pathToFileURL(resolve(KERNEL_REPO, "bindings/host/preferences.mjs"))
);
const store = openPreferenceStore({
  path: ":memory:",
  validate: (v) => !!createAgentDesign("workbench", v),
});
try {
  const handler = createPreferenceHandler({
    store,
    authorize: () => ({ org: "o", subject: "me" }),
  });
  const client = () =>
    createDesignClient("https://example.test/preferences", (u, opts) =>
      handler(new Request(u, opts)),
    );
  const a = client(),
    b = client();
  await a.save("user", 0, { components: ["chart"] });
  await assert.rejects(
    b.save("user", 0, { components: [] }),
    DesignRevisionConflict,
  );
  const observed = await b.load("user", 0);
  assert.deepEqual(observed.value.components, ["chart"]);
  assert.equal(await b.load("user", 1), undefined);
  await b.rollback("user", 1, 0);
  assert.deepEqual((await a.load("user", 1)).value, {});
} finally {
  store.close();
}
console.log(
  "PASS Loom Tasks.emit (" +
    (database ? "PGlite test table" : "SQL stub") +
    "), MRI native AG-UI, Ark contract, host/kit preference sync",
);
