import {
  createWorkflow,
  runWorkflowWorker,
  createSessionContext,
  createContextStore,
  createKernelTelemetry,
  createKernelClient,
} from "@shiluyuan/agent-kernel-client";
import {
  createToolCardRegistry,
  restoreCheckpoint,
  replayEvents,
} from "@shiluyuan/agent-ui-kit/core";
import { projectWorkflowSnapshot } from "@shiluyuan/agent-ui-kit/adapters/workflow";
import { openJournal } from "./node_modules/@shiluyuan/agent-ui-kit/examples/sqlite-host.mjs";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
const dir = await mkdtemp(join(tmpdir(), "consumer-")),
  path = join(dir, "journal.db"),
  config = join(dir, "kernel.json");
const binary = resolve(process.argv[2]);
let db = new DatabaseSync(path);
try {
  const journal = openJournal(db),
    store = createContextStore(db);
  const root = createSessionContext({
    tenantId: "tenant",
    subjectId: "user",
    sessionId: "base",
    workspaceRef: "w",
    policyRef: "p",
    agentRef: "desk",
  });
  root.remember("note", "Synthetic note");
  const sessionId = "session";
  const branch = root.fork(sessionId, { copyMemory: true });
  store.save(branch);
  const ctx = store.load(branch.scope).context;
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { w: dir },
      policies: {
        p: {
          backends: ["bridge-v1"],
          workspaces: ["w"],
          capabilities: ["stream"],
          bridgeAgents: ["desk"],
        },
      },
      backends: {},
      bridgeAgents: {
        desk: {
          program: {
            command: process.execPath,
            args: [resolve("workflow-peer.mjs")],
          },
          capabilities: ["stream"],
        },
      },
    }),
  );
  const publish = (type, data, runId = "parent") =>
    journal.publish(sessionId, { type, data, runId });
  publish("run.started", {});
  // Simulate a lost receipt while the process remains live. The Kernel suite
  // separately exercises recovery across OS processes with durable checkpoints.
  let prev;
  const receipts = new Map(),
    reports = [],
    seen = [];
  const opts = {
    id: "private-workflow",
    version: "1",
    steps: [
      { id: "one" },
      { id: "two" },
      { id: "merge", dependsOn: ["one", "two"] },
    ],
    concurrency: 2,
    save(s, expected) {
      assert.equal(prev?.revision ?? 0, expected);
      const project = (previous) =>
        projectWorkflowSnapshot(s, {
          workflowId: "private-workflow",
          version: "1",
          runId: "parent",
          activityId: "plan",
          title: "Overview",
          previous,
        });
      const [draft] = project(prev);
      assert.ok(draft);
      assert.deepEqual(project(s), []);
      journal.publish(sessionId, draft);
      prev = structuredClone(s);
    },
    async run({ operationId, signal, id, dependencies }) {
      seen.push(id);
      publish("run.started", { parentRunId: "parent" }, id);
      const trace = createKernelTelemetry({
        model: "mock",
        price: {
          version: "v1",
          currency: "USD",
          model: "mock",
          perMillion: { input: "1.5", output: "5" },
        },
      });
      const { execution } = await ctx.prepare(
        {
          executionId: operationId,
          epoch: "1",
          sessionId,
          runId: id,
          input: id,
          workspaceRef: "w",
          policyRef: "p",
          backend: "bridge-v1",
          agentRef: "desk",
          requiredCapabilities: ["stream"],
        },
        { memoryKeys: ["note"] },
      );
      if (id === "merge")
        assert.deepEqual(
          dependencies.map((x) => x.resultRef),
          ["private-one", "private-two"],
        );
      const client = await createKernelClient({
        binary,
        config,
        ...trace.wrap({
          commitEvent: (e) => {
            journal.commitFact(e);
            assert.deepEqual(journal.commitFact(e), []);
          },
        }),
      });
      const receipt = await runWorkflowWorker(signal, client, execution);
      reports.push(trace.snapshot());
      assert.equal(receipt.status, "succeeded");
      const result = { status: "succeeded", resultRef: "private-" + id };
      receipts.set(operationId, result);
      if (id === "two") throw Error("dropped receipt");
      return result;
    },
  };
  const mid = await createWorkflow(opts).completion;
  assert.equal(mid.status, "unconfirmed");
  assert.equal(seen.length, 2);
  const partial = restoreCheckpoint(
    sessionId,
    journal.snapshot(sessionId).checkpoint,
  );
  assert.ok(
    [...partial.entries.values()].some(
      (e) => e.kind === "activity" && e.value.status === "interrupted",
    ),
  );
  const finish = await createWorkflow({
    ...opts,
    resume: mid,
    reconcile: ({ operationId }) => receipts.get(operationId),
  }).completion;
  assert.equal(finish.status, "succeeded");
  assert.deepEqual(seen, ["one", "two", "merge"]);
  assert.ok(
    reports.every(
      (r) =>
        r.cost === "0.000085" &&
        r.tools.succeeded === 1 &&
        r.cleanup === "confirmed" &&
        !r.incomplete,
    ),
  );
  publish("run.status", { status: "succeeded" });
  db.close();
  db = new DatabaseSync(path);
  const again = openJournal(db);
  const state = restoreCheckpoint(
    sessionId,
    again.snapshot(sessionId).checkpoint,
  );
  const events = again.readPage(sessionId).events;
  assert.deepEqual(state.entries, replayEvents(sessionId, events).entries);
  assert.doesNotMatch(
    JSON.stringify(events),
    /private-|operationId|Synthetic note/,
  );
  const registry = createToolCardRegistry({ metrics: "table" });
  const html = renderToStaticMarkup(
    el(
      R.AgentUI,
      { preset: "detailed" },
      el(R.Conversation, { state, toolCards: { registry } }),
    ),
  );
  const vue = await renderToString(
    createSSRApp({
      render: () =>
        h(V.AgentUI, { preset: "detailed" }, () =>
          [...state.entries.values()].map((entry) =>
            entry.kind === "tool"
              ? h(V.ToolOutputCard, { sessionId, entry, registry })
              : entry.kind === "activity"
                ? h(V.ActivityCard, { entry })
                : null,
          ),
        ),
    }),
  );
  for (const body of [html, vue]) {
    assert.equal(body.match(/<table/g)?.length, 3);
    assert.match(body, /3 \/ 3/);
    assert.doesNotMatch(body, /private-|Synthetic note/);
  }
  console.log(
    "PASS packaged Kernel and UI Kit, 3 Rust workers, interrupted fan-in, 3 tools with reused call ID, measured usage, replay after SQLite reopen, React & Vue SSR; public event count",
    events.length,
  );
} finally {
  db.close();
  await rm(dir, { recursive: true, force: true });
}
