// Run against the pinned source checkouts in CI. Only pure upstream producers execute here.
import assert from "node:assert/strict";
import { join } from "node:path";
import { build } from "esbuild";
import { projectEkkoPlan } from "@shiluyuan/agent-ui-kit/adapters/ekko";
import { projectOrcaTool } from "@shiluyuan/agent-ui-kit/adapters/orca";
import { projectMausEvent } from "@shiluyuan/agent-ui-kit/adapters/openmausbot";
import {
  replayEvents,
  selectTimeline,
  createCheckpoint,
  restoreCheckpoint,
} from "@shiluyuan/agent-ui-kit/core";

async function producer(repo, file) {
  const target = join(process.env.UPSTREAM_ROOT ?? "upstream", repo, file);
  const { outputFiles } = await build({
    entryPoints: [target],
    bundle: true,
    platform: "node",
    format: "esm",
    write: false,
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(outputFiles[0].contents).toString("base64")
  );
}
const { RunTaskPlan, UpdatePlanTool } = await producer(
  "ekko",
  "packages/ekko-agent/src/tools/plan.ts",
);
const { structuredAgentSessionToolCallBlock } = await producer(
  "orca",
  "src/shared/agent-session/view/messages/structured-agent-session-tool-call-block.ts",
);
const { acpToolEndEvents } = await producer(
  "maus",
  "server/drivers/acp/tool-items.ts",
);
const { endTurn } = await producer("maus", "server/drivers/acp/turn-state.ts");
const stopped = endTurn({ state: { stopped: true }, flushAssistantText() {} }, true, null, "test");
assert.deepEqual(stopped, { ok: true, stopReason: "cancelled" });
const drafts = [];
const context = {
  nativeRunId: "ekko-native",
  runId: "run-ekko",
  title: "Prepare delivery",
};
const plan = new RunTaskPlan(context.nativeRunId, (snapshot) => {
  assert.deepEqual(
    projectEkkoPlan(snapshot, { ...context, nativeRunId: "other" }),
    [],
  );
  drafts.push(...projectEkkoPlan(snapshot, context));
});
const tool = new UpdatePlanTool();
const step = { id: "review", step: "Review", status: "in_progress" };
const response = await tool.execute(
  { plan: [step] },
  { updatePlan: (update) => plan.update(update) },
);
assert.equal(response.ok, true);
plan.finish("ended");
const orca = (state) =>
  structuredAgentSessionToolCallBlock(
    { kind: "tool-call", state, name: "Read", input: { path: "unpublished" } },
    "same-call",
  );
for (const state of ["running", "completed"])
  drafts.push(...projectOrcaTool(orca(state), { runId: "run-orca" }));
assert.equal(
  projectOrcaTool(
    { ...orca("failed"), endedAs: "unverifiable" },
    { runId: "run-orca" },
  )[0].data.status,
  "unknown",
);
const ended = new Set();
const end = () =>
  acpToolEndEvents(
    { status: "failed", rawOutput: "unpublished" },
    "same-call",
    ended,
    { ids: new Set(), servers: new Set() },
  );
for (const frame of end())
  drafts.push(...projectMausEvent(frame, { runId: "run-maus" }));
assert.deepEqual(end(), []);
assert.ok(!JSON.stringify(drafts).includes("unpublished"));
drafts.push(...projectMausEvent({ type: "turn.completed", ...stopped }, { runId: "run-maus" }));
const events = drafts.map((d, i) => ({
  ...d,
  version: 1,
  id: "e-" + i,
  sequence: i + 1,
  sessionId: "shared",
  createdAt: "2026-12-01T00:00:00Z",
}));
const state = replayEvents("shared", events);
assert.equal(state.runs.get("run-maus").status, "cancelled");
assert.equal(restoreCheckpoint("shared", createCheckpoint(state)).runs.get("run-maus").status, "cancelled");
const view = (preset) =>
  selectTimeline(restoreCheckpoint("shared", createCheckpoint(state)), {
    preset,
  }).rows.map((r) => r.entry);
assert.deepEqual(view("compact"), []);
const rows = view("detailed");
assert.deepEqual(
  rows.map((e) => [e.runId, e.kind, e.status ?? e.value.status]),
  [
    ["run-ekko", "activity", "ended"],
    ["run-orca", "tool", "succeeded"],
    ["run-maus", "tool", "failed"],
  ],
);
assert.equal(rows[0].value.revision, 2);
console.log(
  "PASS original Ekko RunTaskPlan and UpdatePlanTool, Orca structured call and OpenMausBot ACP completion through the published adapters, presets and replay",
);
