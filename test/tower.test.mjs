import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyEvents,
  createCheckpoint,
  createConversation,
  restoreCheckpoint,
  ResyncRequired,
} from "../dist/core/index.js";
import { projectTowerEvent } from "../dist/adapters/tower.js";
import { id as sessionId, time, view } from "./support/scenario.mjs";

const runId = "turn";
const frame = (event, cursor) => ({ t: "agent_event", sessionId, event, cursor });
const delta = { t: "text_delta", delta: "你" };
const text = { t: "text", delta: "你好，世界" };
const start = { t: "tool_use", id: "file#0", name: "Edit", input: { path: "private" } };
const result = {
  t: "tool_result",
  id: start.id,
  ok: true,
  content: "private",
  detail: { filePath: "private" },
};
const permission = { t: "permission", id: "p", command: "private", reason: "private" };
const project = (state, msg, extra) =>
  projectTowerEvent(msg, { sessionId, runId, state, ...extra });
function commit(state, drafts) {
  const events = drafts.map((draft, i) => ({
    ...draft,
    sessionId,
    createdAt: time,
    version: 1,
    sequence: state.sequence + 1 + i,
    id: "event-" + (state.sequence + i),
  }));
  const checkpoint = JSON.stringify(createCheckpoint(applyEvents(state, events)));
  assert.doesNotMatch(checkpoint, /private/);
  return restoreCheckpoint(sessionId, JSON.parse(checkpoint));
}
const begin = () =>
  commit(createConversation(sessionId), [{ runId, type: "run.started", data: {} }]);
const push = (state, e, options) => commit(state, project(state, frame(e), options));
const entries = (s, kind) => [...s.entries.values()].filter((e) => e.kind === kind);

test("Tower duplicate delivery, cursor gaps, cross-session frames and native sync", () => {
  const s = begin(),
    after = { epoch: "a", seq: 1 };
  const next = { epoch: "a", seq: 2 };
  assert.deepEqual(project(s, frame(delta, after), { after }), []);
  assert.deepEqual(project(s, { ...frame(text), sessionId: "other" }), []);
  assert.deepEqual(project(createConversation("other"), frame(text)), []);
  assert.deepEqual(project(s, { t: "provider_state", sessionId, state: { text: "private" } }), []);
  assert.equal(project(s, frame(delta, next), { after })[0].type, "message.delta");
  for (const value of [
    undefined,
    { epoch: "b", seq: 2 },
    { epoch: "a", seq: 3 },
    { epoch: "a", seq: 1.5 },
  ])
    assert.throws(() => project(s, frame(delta, value), { after }), ResyncRequired);
  assert.throws(() => project(s, frame(delta, next)), ResyncRequired);
  const sync = {
    t: "session_sync",
    sessionId,
    cursor: after,
    historyRequired: false,
    pending: [permission],
  };
  assert.deepEqual(project(s, sync, { after }), []);
  assert.throws(() => project(s, { ...sync, historyRequired: true }, { after }), ResyncRequired);
  assert.throws(() => project(s, { ...sync, cursor: next }, { after }), ResyncRequired);
  assert.throws(() => project({ ...s, partialHistory: true }, frame(text)), ResyncRequired);
});

test("Tower final text replaces deltas in its own run after every checkpoint", () => {
  let s = push(begin(), delta);
  s = push(s, delta, { runId: "other" });
  s = push(s, { ...delta, delta: "好" });
  s = push(s, text);
  s = push(s, { ...delta, delta: "第二句" });
  s = push(s, start);
  s = push(s, { ...text, delta: "第三句" });
  assert.deepEqual(
    entries(s, "message").map((e) => [e.text, e.status]),
    [
      ["你好，世界", "complete"],
      ["你", "streaming"],
      ["第二句", "complete"],
      ["第三句", "complete"],
    ],
  );
  assert.equal(view(s).split("你好，世界").length, 2);
  assert.deepEqual(
    project(s, frame({ t: "idle", providerIdle: false, providerQueuedTurns: 1 })),
    [],
  );
  s = push(s, { t: "error", code: "private", message: "private" });
  assert.equal(s.runs.get(runId).status, "running");
  assert.equal(s.runs.get(runId).code, "tower.agent_error");
  const closed = commit(s, [{ type: "run.status", runId, data: { status: "interrupted" } }]);
  assert.equal(entries(closed, "tool")[0].status, "unknown");
  assert.throws(() => push(closed, text), /closure/);
});

test("Tower keeps raw thinking, tool bodies, nested calls and unreviewed permissions private", () => {
  let s = begin();
  for (const event of [
    { t: "thinking_delta", delta: "private" },
    { t: "thinking", delta: "private" },
    { ...start, parentToolId: "parent" },
    result,
    permission,
    { t: "session", sid: "private" },
  ])
    assert.deepEqual(project(s, frame(event)), []);
  s = push(s, { t: "thinking", delta: "private" }, { publicSummary: "已检查" });
  s = push(s, start);
  assert.deepEqual(project(s, frame(start)), []);
  assert.throws(() => push(s, { ...start, name: "Other" }), /identity/);
  const progress = {
    t: "tool_progress",
    id: start.id,
    kind: "output",
    delta: "private",
    truncated: true,
  };
  assert.deepEqual(project(s, frame(progress)), []);
  s = push(s, progress, { publicTerminalDelta: "公开" });
  s = push(s, progress, { publicTerminalDelta: "输出" });
  assert.equal(entries(s, "terminal")[0].value.text, "公开输出");
  assert.equal(entries(s, "terminal")[0].value.truncated, true);
  const denied = { ...result, ok: false, denied: true };
  s = push(s, denied);
  assert.equal(entries(s, "tool")[0].status, "denied");
  assert.deepEqual(project(s, frame(denied)), []);
  assert.throws(() => push(s, result), /Conflicting/);
  s = push(s, permission, { publicApprovalTitle: "申请操作" });
  assert.deepEqual(
    entries(s, "approval")[0].request.options.map((o) => o.id),
    ["once", "deny"],
  );
  assert.deepEqual(project(s, frame(permission), { publicApprovalTitle: "申请操作" }), []);
  const expanded = push(begin(), permission, {
    publicApprovalTitle: "申请操作",
    alwaysScope: "session",
  });
  assert.equal(entries(expanded, "approval")[0].request.options[1].scope, "session");
  assert.doesNotMatch(view(s, { preset: "detailed" }), /private/);
});

test("Tower late public diff updates a single split tool and cannot move to another call", () => {
  const publicDiff = { changeId: "patch", patch: "-old\n+new", truncated: false };
  let s = push(begin(), start, { publicInput: { file: "approved" } });
  s = push(s, result, { publicOutput: "done" });
  s = push(s, result, { publicDiff });
  assert.deepEqual(project(s, frame(result), { publicDiff }), []);
  assert.equal(entries(s, "tool")[0].output, "done");
  assert.equal(entries(s, "diff")[0].value.callId, start.id);
  s = push(s, { ...start, id: "file#1" });
  assert.throws(() => push(s, { ...result, id: "file#1" }, { publicDiff }), /identity/);
  s = push(s, { ...result, id: "file#1", ok: false });
  assert.equal(entries(s, "tool")[1].status, "failed");
});

test("Tower plan and token snapshots revise in place, compact clears stale context", () => {
  const plan = { t: "plan", items: [{ text: "检查", state: "doing" }] };
  const usage = {
    t: "usage",
    inputTokens: 20,
    outputTokens: 10,
    costMicros: 77,
    contextUsedTokens: 30,
    contextWindow: 200,
  };
  let s = push(push(begin(), plan), usage);
  assert.deepEqual(project(s, frame(plan)), []);
  assert.deepEqual(project(s, frame(usage)), []);
  s = push(s, { ...plan, items: [{ text: "检查", state: "done" }] });
  const [activity] = entries(s, "activity");
  assert.equal(activity.value.revision, 2);
  assert.equal(activity.value.status, "succeeded");
  s = push(s, { t: "usage", inputTokens: 0, outputTokens: 11 });
  assert.equal(entries(s, "usage")[0].value.counts.input, "20");
  assert.throws(() => push(s, { ...usage, inputTokens: 2 ** 53 }), /token/);
  s = push(s, { t: "context_reset", reason: "compact" });
  const [e] = entries(s, "usage");
  assert.equal(e.value.counts.contextUsed, "0");
  assert.equal(e.value.counts.contextLimit, "200");
  assert.equal(e.value.revision, 3);
});

// Optional native verification with Tower's own checked-out source and fixture.
if (process.env.TOWER_REPO)
  test("Tower native Bus and SessionReplay resume through UI Kit projection", async () => {
    const root = resolve(process.env.TOWER_REPO, "packages");
    const load = (path) => import(pathToFileURL(resolve(root, path)));
    const { ChatReducer } = await load("shared/src/chat.ts");
    const { CodexAppServerNormalizer } = await load(
      "server/src/adapter/codex-app-server-normalize.ts",
    );
    const { Bus } = await load("server/src/events/bus.ts");
    const { SessionReplay } = await load("server/src/ws/replay.ts");
    const capture = await readFile(
      resolve(root, "server/test/fixtures/codex-app-server-events.jsonl"),
      "utf8",
    );
    const reducer = new ChatReducer(),
      parser = new CodexAppServerNormalizer();
    const bus = new Bus(),
      replay = new SessionReplay();
    let s = begin(),
      after = replay.resume(sessionId).cursor;
    const off = bus.subscribe(({ msg }) => replay.append(msg.sessionId, msg.event));
    for (const rpc of capture.trim().split("\n").map(JSON.parse)) {
      for (const event of parser.normalize(rpc).events) {
        reducer.push(event);
        bus.publish(["session:" + sessionId], frame(event));
      }
    }
    off();
    const resume = replay.resume(sessionId, after);
    assert.equal(resume.historyRequired, false);
    for (const msg of resume.frames) {
      s = commit(s, project(s, msg, { after }));
      after = msg.cursor;
      assert.deepEqual(project(s, msg, { after }), []);
    }
    const blocks = reducer.messages.flatMap((m) => m.blocks ?? []);
    assert.deepEqual(
      entries(s, "message").map((e) => e.text),
      blocks.filter((b) => b.t === "text").map((b) => b.content),
    );
    assert.deepEqual(
      entries(s, "tool").map((e) => e.id),
      blocks.filter((b) => b.t === "tool").map((b) => b.toolId),
    );
    assert.equal(entries(s, "usage")[0].value.counts.input, "50");
    assert.equal(entries(s, "reasoning").length, 0);
    assert.match(view(s), /你好，世界/);
    assert.doesNotMatch(
      JSON.stringify(createCheckpoint(s)),
      /git status|tmp\/worktree|src\/a.ts|example.test|检查项目/,
    );
  });
