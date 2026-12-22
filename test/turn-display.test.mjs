import assert from "node:assert/strict";
import { test } from "node:test";
import { projectPublicProcess } from "../examples/workspace/sessions/public-process.mjs";
import {
  createAgentDesign,
  projectTurnProcess,
  resultWorkspaceOptions,
  createTurnWindow,
} from "@shiluyuan/agent-ui-kit/core";
import { fixture, turn, windowPage } from "./support/session-fixture.mjs";

const design = createAgentDesign();
const row = turn("A");
const event = (sequence, type, data) => ({
  sequence,
  type,
  data,
  runId: "rA",
  sessionId: "A",
  createdAt: new Date(1000 + sequence * 100).toISOString(),
});

test("turn process admits only public summaries, tracks sparse tool and stage revisions, and ignores unrelated runs", () => {
  const publicSummary = { messageId: "m", visibility: "public-summary", text: "核对明细" };
  const events = [
    event(1, "reasoning.delta", { ...publicSummary, text: "核对" }),
    event(2, "reasoning.delta", { ...publicSummary, visibility: "private", text: "private-trace" }),
    event(3, "reasoning.completed", publicSummary),
    event(4, "reasoning.completed", { messageId: "m", text: "private-trace" }),
    event(5, "activity.snapshot", {
      activityId: "a",
      revision: 1,
      title: "核对数据",
      status: "running",
      explanation: "private-plan",
    }),
    event(6, "activity.delta", {
      activityId: "a",
      revision: 2,
      baseRevision: 1,
      changes: { status: "succeeded" },
    }),
    event(7, "activity.delta", {
      activityId: "a",
      revision: 3,
      baseRevision: 1,
      changes: { title: "private-plan" },
    }),
    event(8, "tool.started", {
      callId: "t",
      name: "合并明细",
      input: { summary: "private-input" },
    }),
    event(9, "tool.progress", { callId: "t", completed: 1, total: 3, message: "private-progress" }),
    event(20, "tool.completed", {
      callId: "t",
      status: "succeeded",
      output: { visibility: "public-summary", summary: "核验 3 行", value: "private-result" },
    }),
    event(21, "tool.completed", {
      callId: "z",
      status: "failed",
      output: { summary: "private-result" },
      error: "private-diagnostic",
    }),
    { ...event(22, "tool.started", { name: "private-wrong-run" }), runId: "rB" },
    { ...event(23, "tool.started", { name: "private-wrong-session" }), sessionId: "B" },
  ];
  const p = projectTurnProcess("A", row, events, design);
  const entries = [...p.state.entries.values()];
  assert.deepEqual(
    entries.map((e) => e.kind),
    ["reasoning", "message", "tool", "tool"],
  );
  assert.equal(entries[0].text, "核对明细");
  assert.equal(entries[1].text, "核对数据 · 完成");
  assert.equal(entries[2].name, "合并明细");
  assert.equal(p.describeTool(entries[2]).result, "核验 3 行");
  assert.deepEqual(
    p.timing.spans.map((s) => s.durationMs),
    [200, 1200],
  );
  assert.doesNotMatch(JSON.stringify([entries, entries.slice(2).map(p.describeTool)]), /private-/);
  assert.equal(
    projectTurnProcess("A", row, events, createAgentDesign("sidebar")).state.entries.size,
    0,
  );
});

test("opened detail tails from sparse through and explicit pages, never polling a collapsed history", async () => {
  let through = 10;
  const cursors = [];
  const w = createTurnWindow({
    sessionId: "A",
    host: fixture({
      readTurnWindow: async () =>
        windowPage("A", { through, items: [turn("A", { lastSequence: through })] }),
      readRunDetails: async ({ after }) => {
        cursors.push(after);
        const seq = after === undefined ? 4 : after === 4 ? 6 : through;
        return {
          through,
          nextCursor: seq === 4 ? 4 : null,
          events: [event(seq, "tool.started", { name: "工具" })],
        };
      },
    }),
  });
  await w.jump();
  await w.details("rA");
  await w.sync(10);
  assert.deepEqual(cursors, [undefined]);
  await w.details("rA", true);
  through = 17;
  await w.sync(17);
  assert.deepEqual(cursors, [undefined, 4, 10]);
  assert.deepEqual(
    w.getSnapshot().detail.page.events.map((e) => e.sequence),
    [4, 6, 17],
  );
  w.collapse();
  through = 20;
  await w.sync(20);
  assert.equal(cursors.length, 3);
  w.dispose();
});

const file = { resourceId: "report", version: "8" };
const base = { file, runId: "rA", name: "report.json" };
test("result projection allows structured data but no untrusted actions, HTML handlers, URLs, or incomplete edits", async () => {
  const text = JSON.stringify({
    data: { columns: ["部门", "指标"], rows: [["研发", 22]] },
    query: true,
    sql: "SELECT 1",
    comment: true,
    references: [{ title: "口径", excerpt: "按周", open: "javascript:alert(1)" }, null],
    changes: [
      { path: "file.ts", before: "a", after: "b" },
      { path: "bad", before: 2 },
    ],
    files: [{ name: "remote", url: "https://invalid" }],
  });
  const o = resultWorkspaceOptions({ ...base, text }, design);
  assert.equal(o.data.rows[0][1], 22);
  assert.equal(o.changes.length, 1);
  assert.deepEqual(o.references, [{ title: "口径", excerpt: "按周" }]);
  assert.equal(o.query, undefined);
  assert.equal(o.comment, undefined);
  assert.equal(o.files, undefined);
  const calls = [];
  const withHost = resultWorkspaceOptions({ ...base, text }, design, {
    query: (...args) => calls.push(args),
  });
  const { signal } = new AbortController();
  await withHost.query("SELECT 2", signal);
  assert.deepEqual(calls, [[{ runId: "rA", ...file }, "SELECT 2", signal]]);
  assert.deepEqual(resultWorkspaceOptions({ ...base, text, truncated: true }, design), { design });
  assert.deepEqual(
    resultWorkspaceOptions({ ...base, text: '{"columns":["x"],"rows":[[{}]]}' }, design),
    { design },
  );
});

test("quoted CSV keeps identifiers, escaped quotes and embedded newlines, malformed rows fall back to text", () => {
  const csv = (text) => resultWorkspaceOptions({ ...base, name: "data.csv", text }, design).data;
  assert.deepEqual(csv('\ufeff地区,数量,编号\r\n"海,淀",12,001\r\n"高""新\n区",0,103\r\n'), {
    columns: ["地区", "数量", "编号"],
    rows: [
      ["海,淀", 12, "001"],
      ['高"新\n区', 0, 103],
    ],
  });
  for (const text of ['a,b\n"x,2', "a,b\nx", 'a,b\n"a"b,2']) assert.equal(csv(text), undefined);
});

test("version comparison keeps only one still-authorized complete previous revision in the same run and resource", async () => {
  const older = { ...file, version: "7" },
    different = { resourceId: "other", version: "5" };
  let files = [older, file, different];
  const w = createTurnWindow({
    sessionId: "A",
    host: fixture({
      readTurnWindow: async () => windowPage("A", { items: [turn("A", { files })] }),
      readResult: async (req) => ({ ...req, name: "file.rs", content: "version " + req.version }),
    }),
  });
  await w.jump();
  await w.readResult("rA", different);
  await w.readResult("rA", older);
  assert.equal(w.getSnapshot().result.compareFrom, undefined);
  await w.readResult("rA", file);
  const p = w.getSnapshot().result;
  assert.deepEqual(p.compareFrom, { version: "7", text: "version 7" });
  assert.deepEqual(resultWorkspaceOptions(p, design).changes, [
    { path: "file.rs · v7 → v8", before: "version 7", after: "version 8" },
  ]);
  files = [file];
  await w.jump();
  assert.equal(w.getSnapshot().result.compareFrom, undefined);
  files = [];
  await w.jump();
  assert.equal(w.getSnapshot().result, undefined);
  w.dispose();
});

test("the sessions server drops native tool I/O and private reasoning before persistence", () => {
  const project = (type, data) =>
    projectPublicProcess({ eventVersion: 1, scope: "run", runId: "r1", type, data });
  const sensitive = { messageId: "m", text: "secret" };
  assert.deepEqual(project("reasoning.delta", sensitive), []);
  assert.deepEqual(project("reasoning.completed", { ...sensitive, visibility: "private" }), []);
  assert.deepEqual(project("tool.input.delta", { callId: "t", text: "secret" }), []);
  assert.deepEqual(project("terminal.output", { text: "secret" }), []);
  const approved = { messageId: "m", visibility: "public-summary", text: "核对总数" };
  assert.deepEqual(
    project("reasoning.completed", { ...approved, raw: "secret" })[0].data,
    approved,
  );
  const results = [
    ...project("tool.started", { callId: "t", name: "读取报表", input: { secret: true } }),
    ...project("tool.progress", { callId: "t", completed: 1, total: 2, message: "secret" }),
    ...project("tool.completed", {
      callId: "t",
      status: "succeeded",
      output: "secret",
      error: "secret",
    }),
    ...project("activity.snapshot", {
      activityId: "plan",
      kind: "plan",
      title: "secret",
      status: "running",
      revision: 1,
    }),
    ...project("activity.delta", {
      activityId: "plan",
      revision: 2,
      baseRevision: 1,
      changes: { status: "succeeded", explanation: "secret" },
    }),
  ];
  assert.equal(results.length, 5);
  assert.doesNotMatch(JSON.stringify(results), /secret/);
  assert.equal(results[0].data.name, "读取报表");
  assert.equal(results[1].data.completed, 1);
  assert.equal(results[3].data.title, "执行计划");
});

test("the live process stops loading automatically at 500 events and resumes on demand", async () => {
  let through = 50;
  const cursors = [];
  const w = createTurnWindow({
    sessionId: "A",
    host: fixture({
      readTurnWindow: async () =>
        windowPage("A", { through, items: [turn("A", { lastSequence: through })] }),
      readRunDetails: async ({ after = 0, limit }) => {
        cursors.push(after);
        return {
          through,
          nextCursor: null,
          events: Array.from({ length: limit }, (_, i) =>
            event(after + i + 1, "activity.snapshot", {}),
          ),
        };
      },
    }),
  });
  await w.jump();
  await w.details("rA");
  for (through = 100; through <= 550; through += 50) await w.sync(through);
  assert.equal(cursors.length, 10);
  assert.equal(w.getSnapshot().detail.page.nextCursor, 500);
  assert.equal(w.getSnapshot().detail.page.events.length, 500);
  await w.details("rA", true);
  assert.equal(cursors.at(-1), 500);
  assert.equal(w.getSnapshot().detail.page.events.length, 550);
  w.dispose();
});
