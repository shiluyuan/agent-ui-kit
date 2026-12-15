import assert from "node:assert/strict";
import test from "node:test";
import {
  applyEvents, createCheckpoint, replayEvents, restoreCheckpoint,
} from "../dist/core/index.js";
import { projectEkkoPlan } from "../dist/adapters/ekko.js";
import { projectMausEvent } from "../dist/adapters/openmausbot.js";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import { id, seal, view, fact, comparable } from "./support/scenario.mjs";

const restore = state => restoreCheckpoint(id, JSON.parse(JSON.stringify(createCheckpoint(state))));
const rows = state => [...state.entries.values()];
const asRow = ({ type, data, runId }) => [type, data, runId];
const end = status => ["run.status", { status }];
const child = (phase, status, extra) => asRow(projectKernelEvent(fact("delegation.observed", {
  nativeChildId: "kid", phase, ...(status && { status }), ...extra,
}))[0]);

function replay(drafts) {
  const events = seal(drafts);
  const live = replayEvents(id, events);
  const split = Math.max(events.length - 1, 0);
  const resumed = applyEvents(restore(replayEvents(id, events.slice(0, split))), events.slice(split));
  assert.deepEqual(resumed.entries, live.entries);
  assert.deepEqual(comparable(resumed), comparable(live));
  assert.deepEqual(restore(live).entries, live.entries);
  return live;
}

test("late child progress never reopens a terminal observation, including detached work", () => {
  const launched = child("started", "running", { background: true });
  const done = child("ended", "succeeded", { summary: "finished" });
  const late = child("updated", "running", { summary: "old partial" });
  const parent = end("succeeded");
  assert.equal(rows(replay([launched, parent]))[0].value.status, "running");
  for (const tail of [[parent, done, late], [done, late, parent], [done, late]]) {
    const state = replay([launched, ...tail]);
    assert.deepEqual(rows(state)[0].value, { ...done[1], background: true });
    assert.doesNotMatch(view(state, { preset: "detailed" }), /old partial/);
  }
  assert.throws(() => replay([done, child("ended", "failed")]), /conflict/i);
  assert.equal(rows(replay([done, child("ended", "closed")]))[0].value.status, "succeeded");
  assert.equal(rows(replay([launched, child("ended")]))[0].value.status, "unknown");
});

test("delegation tries isolate metadata, enforce revisions and reject same-version conflicts", () => {
  const first = child("ended", "failed", { attempt: 1, revision: 6, summary: "first" });
  const retry = child("started", "running", { attempt: 2, revision: 1 });
  const step = child("updated", "running", { attempt: 2, revision: 2, summary: "second" });
  const state = replay([first, retry, first, child("ended", "failed")]);
  assert.deepEqual(rows(state)[0].value, retry[1]);
  assert.deepEqual(rows(replay([first, retry, step, step, retry]))[0].value, step[1]);
  assert.throws(() => replay([retry, step, child("ended", "succeeded", { attempt: 2, revision: 2 })]), /conflict/i);
  assert.throws(() => replay([child("started", "running", { attempt: 0 })]), /Invalid/);
});

const ctx = { nativeRunId: "native", runId: "chat", title: "Work" };
const plan = {
  runId: "native", planId: "plan", revision: 1, executionState: "running",
  explanation: "Check <scope>", plan: [{ id: "s", step: "Read", status: "in_progress" }],
};
const project = p => asRow(projectEkkoPlan(p, ctx)[0]);

test("Ekko explanations survive both renderers, identical revisions are harmless and contradictions fail", async () => {
  const initial = project(plan);
  const state = replay([initial, initial]);
  assert.equal(rows(state).length, 1);
  assert.equal(rows(state)[0].value.explanation, plan.explanation);
  assert.match(view(state, { preset: "detailed" }), /Check &lt;scope&gt;/);
  const { h, createSSRApp } = await import("vue");
  const { renderToString } = await import("vue/server-renderer");
  const { ActivityCard } = await import("../dist/vue/index.js");
  const vue = createSSRApp(() => h(ActivityCard, { entry: rows(state)[0], mode: "detailed" }));
  assert.match(await renderToString(vue), /Check &lt;scope&gt;/);
  assert.throws(() => replay([initial, project({ ...plan, explanation: "Other" })]), /conflict/i);
  const explicitEnd = project({ ...plan, revision: 2, executionState: "ended" });
  const settled = replay([initial, explicitEnd, end("failed"), explicitEnd]);
  assert.equal(rows(settled)[0].value.status, "ended");
  assert.throws(() => replay([initial, end("failed"), explicitEnd]), /after closure/);
});

test("settle only the matching run's open plans without changing step evidence or minting a revision", () => {
  const open = project(plan);
  const complete = project({ ...plan, plan: [{ ...plan.plan[0], status: "completed" }] });
  for (const [run, partial, full] of [
    ["succeeded", "ended", "succeeded"], ["ended", "ended", "ended"],
    ["cancelled", "cancelled", "cancelled"], ["interrupted", "interrupted", "interrupted"],
    ["failed", "failed", "failed"], ["paused", "ended", "ended"],
  ]) {
    for (const [draft, expected] of [[open, partial], [complete, full]]) {
      const [a, b, step] = rows(replay([
        draft, [draft[0], draft[1], "unrelated"], [draft[0], { ...draft[1], activityId: "s", kind: "step" }],
        end(run), draft,
      ]));
      assert.deepEqual(a.value, { ...draft[1], status: expected });
      assert.equal(b.value.status, "running");
      assert.equal(step.value.status, "running");
    }
  }
  assert.equal(rows(replay([open, end("ended"), end("interrupted")]))[0].value.status, "interrupted");
  assert.equal(rows(replay([complete, end("ended"), end("succeeded")]))[0].value.status, "succeeded");
});

test("OpenMausBot explicit interruption takes priority over ok, across drivers and synthetic boundaries", () => {
  for (const provider of ["codex", "claude", "openai-chat", "muse-code"]) {
    for (const ok of [true, false]) for (const synthetic of [true, false]) {
      const frames = [
        { type: "turn.started", provider },
        { type: "content.delta", streamKind: "assistant_text", itemId: "m", delta: "partial" },
        { type: "turn.completed", provider, ok, synthetic, stopReason: "interrupted" },
      ].flatMap(f => projectMausEvent(f, { runId: "chat" })).map(asRow);
      const state = replay(frames);
      assert.equal(state.runs.get("chat").status, "interrupted");
      assert.equal(rows(state)[0].status, "interrupted");
      assert.equal(rows(state)[0].text, "partial");
    }
  }
});

test("a full empty options snapshot removes stale selection IDs, sparse command updates preserve them", () => {
  const option = { id: "one", label: "Option" };
  const initial = { modes: [option], models: [option], currentModeId: "one", currentModelId: "one" };
  const options = data => asRow(projectKernelEvent(fact("run.options", data))[0]);
  const first = [options(initial), options({ commands: [option] })];
  const selected = drafts => replay(drafts).runs.get("chat").options;
  assert.deepEqual(selected(first), { ...initial, commands: [option] });
  assert.deepEqual(selected([...first, options({ models: [] })]),
    { modes: [option], currentModeId: "one", models: [], commands: [option] });
  assert.deepEqual(selected([...first, options({ modes: [], models: [] })]),
    { modes: [], models: [], commands: [option] });
});
