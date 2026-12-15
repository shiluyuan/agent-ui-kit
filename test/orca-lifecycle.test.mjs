import assert from "node:assert/strict";
import test from "node:test";
import {
  applyEvents, createCheckpoint, createConversation, restoreCheckpoint, selectTimeline,
} from "../dist/core/index.js";
import { projectOrcaTool, selectOrcaEvidence } from "../dist/adapters/orca.js";
import { id, seal } from "./support/scenario.mjs";

const runId = "r";
const running = { type: "tool-call", name: "apply_patch", callId: "c", state: "running", input: "private" };
const diff = { type: "tool-call", name: "Diff", callId: "c", input: { path: "private" } };
const ended = endedAs => ({ ...running, state: "failed", endedAs });
const complete = { ...running, state: "completed" };
const project = (state, block, context) => projectOrcaTool(block, { state, runId, ...context });
const commit = (state, drafts) => {
  const events = seal(drafts.map(d => [d.type, d.data, d.runId]))
    .map((e, i) => ({ ...e, id: "x" + (state.sequence + i), sequence: state.sequence + i + 1 }));
  const next = applyEvents(state, events);
  const checkpoint = createCheckpoint(next);
  assert.doesNotMatch(JSON.stringify(checkpoint), /private/);
  return restoreCheckpoint(id, JSON.parse(JSON.stringify(checkpoint)));
};
const row = (state, block, context) => commit(state, project(state, block, context));
const start = () => row(createConversation(id), running);
const close = state => commit(state, [{ type: "run.status", runId, data: { status: "succeeded" } }]);

test("Orca Diff settles only its own running edit and links an explicitly public patch", () => {
  const publicDiff = { changeId: "a", truncated: false, patch: "-a\n+b" };
  const ctx = { publicDiff, linkedCallId: "c" };
  const native = { ...diff, callId: "row" };
  const two = row(start(), running, { runId: "other" });
  assert.deepEqual(project(two, native), []);
  const state = row(two, native, ctx);
  const [tool, other, change] = [...state.entries.values()];
  assert.equal(tool.status, "unknown");
  assert.equal(other.status, "running");
  assert.deepEqual(change.value, { ...publicDiff, callId: "c" });
  assert.equal(selectOrcaEvidence(state, runId, "c").outcome, "diff");
  assert.deepEqual(project(state, native, ctx), []);
  assert.equal(selectTimeline(state, { preset: "detailed" }).rows.length, 3);
  assert.deepEqual(project(close(state), native, ctx), []);
  assert.throws(() => project(two, { ...running, name: "other" }), /identity/);
  const unlinked = row(createConversation(id), { ...running, name: "read" });
  assert.throws(() => project(unlinked, diff), /identity/);
});

test("Orca late interruption appends evidence once after closure without re-closing a call", () => {
  const unknown = row(start(), ended("unverifiable"));
  const stopped = close(unknown);
  const drafts = project(stopped, ended("interrupted"));
  assert.deepEqual(drafts.map(d => d.type), ["extension.published"]);
  const proven = commit(stopped, drafts);
  assert.equal(selectOrcaEvidence(proven, runId, "c").outcome, "interrupted");
  assert.equal(selectOrcaEvidence(proven, runId, "c").revision, 2);
  assert.equal([...proven.entries.values()][0].status, "unknown");
  assert.equal(proven.runs.get(runId).status, "succeeded");
  assert.deepEqual(project(proven, ended("interrupted")), []);
  assert.deepEqual(project(proven, ended("unverifiable")), []);
  assert.deepEqual(project(proven, running), []);
  assert.throws(() => project(proven, complete), /Conflicting/);
});

test("Orca late proof and ordinary results are repeatable, mismatching details or results are rejected", () => {
  const opts = { publicOutput: { ok: true } };
  const finished = row(start(), complete, opts);
  assert.deepEqual(project(finished, complete, opts), []);
  assert.deepEqual(project(finished, diff), []);
  assert.throws(() => project(finished, complete, { publicOutput: "other" }), /Conflicting/);
  assert.throws(() => project(finished, ended("interrupted")), /Conflicting/);
  assert.throws(() => project(start(), running, { publicInput: "late" }), /Conflicting/);
  const proven = row(row(start(), diff), complete, opts);
  assert.deepEqual(selectOrcaEvidence(proven, runId, "c"),
    { outcome: "succeeded", output: opts.publicOutput, revision: 2 });
  assert.deepEqual(project(proven, complete, opts), []);
  assert.throws(() => project(proven, { ...complete, state: "failed" }), /Conflicting/);
});
