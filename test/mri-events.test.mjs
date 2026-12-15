import test from "node:test";
import assert from "node:assert/strict";
import {
  createMriTurnAdapter,
  projectMriTask,
} from "@shiluyuan/agent-ui-kit/adapters/mri";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";

const scope = { projectId: "p", sessionId: "s", turnId: "t", runId: "r" };
const row = (id, kind, data = {}) => ({
  project: "p",
  id,
  kind,
  data: { turn: "t", ...data },
});
const user = row(1, "turn.user", {
  text: "Run",
  agent: "codex",
  model: "test",
  references: ["private"],
});
const started = row(3, "turn.started");
const done = row(100, "turn.done", { text: "Result" });
function replay(drafts) {
  const state = replayEvents(
    "s",
    drafts.map((d, i) => ({
      ...d,
      version: 1,
      sessionId: "s",
      id: "event-" + i,
      sequence: i + 1,
      createdAt: "2026-11-30T01:02:03Z",
    })),
  );
  return { run: state.runs.get("r"), rows: [...state.entries.values()] };
}
const project = (rows, options = {}) =>
  rows.flatMap(createMriTurnAdapter({ ...scope, ...options }));

test("MRI pipeline, legacy delta and current provider snapshots yield one committed answer", () => {
  const modern = { message: "native", channel: "final" };
  for (const records of [
    [],
    [row(4, "turn.delta", { text: "Partial" })],
    [row(4, "assistant.message", { message: "mri:user", text: "Result" })],
    [
      row(4, "assistant.delta", { ...modern, text: "A" }),
      row(5, "assistant.message", { ...modern, text: "Draft" }),
      row(6, "assistant.message", { ...modern, text: "Revised" }),
    ],
    [
      row(4, "turn.delta", { text: "Partial" }),
      row(5, "assistant.message", { ...modern, text: "Result" }),
    ],
  ]) {
    const drafts = project([user, started, ...records, ...records, done, done]);
    assert.doesNotMatch(JSON.stringify(drafts), /private/);
    const { run, rows } = replay(drafts);
    assert.deepEqual(run.meta, { agentId: "codex", model: "test" });
    assert.equal(run.status, "succeeded");
    assert.deepEqual(
      rows.map((e) => [e.role, e.text, e.status]),
      [
        ["user", "Run", "complete"],
        ["assistant", "Result", "complete"],
      ],
    );
    assert.equal(rows[1].phase, "final_answer");
  }
  assert.equal(replay(project([user])).run.status, "queued");
  assert.equal(replay(project([user, started])).run.status, "running");
});

test("MRI retains multipart answers, commentary and plan revisions under overlapping replay", () => {
  const plan = (status) => ({
    activity: "plan",
    steps: [{ step: "Prepare", status }],
    explanation: "🟢".repeat(1001),
  });
  const frames = [
    user,
    started,
    row(5, "agent.plan", plan("running")),
    row(8, "assistant.message", {
      message: "c",
      text: "Ready",
      channel: "commentary",
    }),
    row(10, "agent.plan", plan("completed")),
    row(11, "assistant.message", {
      message: "a",
      text: "One",
      channel: "final",
    }),
    row(12, "assistant.message", {
      message: "b",
      text: "Two",
      channel: "final",
    }),
    row(15, "turn.done", { text: "One\n\nTwo" }),
  ];
  const drafts = project(frames);
  assert.deepEqual(
    project([...frames.slice(0, 6), ...frames.slice(3)]),
    drafts,
  );
  const { rows } = replay(drafts);
  assert.deepEqual(
    rows.slice(2).map((e) => [e.phase, e.text]),
    [
      ["commentary", "Ready"],
      ["final_answer", "One"],
      ["final_answer", "Two"],
    ],
  );
  assert.equal(rows[1].value.status, "succeeded");
  assert.equal(rows[1].value.revision, 10);
  assert.equal(Array.from(rows[1].value.explanation).length, 1000);
});

test("MRI dispatch discards foreign rows before cursor changes and keeps project archives independent", () => {
  const adapt = createMriTurnAdapter(scope);
  for (const foreign of [
    { ...done, project: "other" },
    { ...done, session: "other" },
    { ...done, session: null },
    row(110, "turn.failed", { turn: "other" }),
  ])
    assert.deepEqual(adapt(foreign), []);
  for (const id of [0, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => adapt({ ...user, id }), /event ID/);
  assert.throws(() => adapt(row(1, "turn.user", { text: 1 })));
  const archive = {
    ...row(900, "artifact.published", {
      id: "file",
      project: "p",
      kind: "document",
      title: "Demo",
      execution: { session: "s", turn: "t" },
    }),
    session: null,
  };
  assert.equal(adapt(archive)[0].type, "artifact.saved");
  assert.deepEqual(adapt(archive), []);
  assert.equal(adapt(user)[0].data.role, "user");
  assert.equal(adapt(done).at(-1).data.status, "succeeded");
  assert.deepEqual(
    adapt(row(101, "assistant.delta", { message: "late", text: "Late" })),
    [],
  );
  assert.equal(
    adapt({ ...archive, id: 901, data: { ...archive.data, id: "new" } })[0].data
      .artifactId,
    "new",
  );
});

test("MRI recovers a tool after restart by execution ID and gates stdout, arguments and errors", () => {
  const input = {
    runtimeCall: "native",
    name: "python_analysis",
    text: "private",
  };
  const frames = [
    started,
    row(4, "tool.input.delta", input),
    row(5, "tool.input.completed", input),
    row(6, "tool.started", { ...input, call: "host" }),
    row(7, "tool.progress", { call: "host", stdout: "private progress" }),
    row(8, "tool.input.completed", input),
    row(9, "tool.failed", { call: "host", message: "private error" }),
    row(10, "tool.progress", { call: "host", message: "late" }),
    row(11, "turn.failed", { reason: "error", message: "private" }),
  ];
  assert.doesNotMatch(JSON.stringify(project(frames)), /private/);
  const { rows } = replay(project(frames, { includeToolDetails: true }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "native");
  assert.equal(rows[0].status, "failed");
  assert.equal(rows[0].input, "private");
  assert.equal(rows[0].progress.message, "private progress");
  assert.equal(rows[0].error, "private error");
});

test("MRI cancellation, timeout and failure leave partial text interrupted and never copy unsuccessful attempts", () => {
  for (const [reason, status] of [
    ["cancelled", "cancelled"],
    ["timeout", "interrupted"],
    ["error", "failed"],
  ]) {
    const drafts = project([
      user,
      started,
      row(4, "reasoning.completed", {
        message: "hidden",
        source: "provider-visible",
        text: "private",
      }),
      row(5, "reasoning.completed", {
        message: "summary",
        source: "summary",
        text: "Public",
      }),
      row(6, "assistant.attempt", { message: "failed", text: "private" }),
      row(7, "assistant.delta", {
        message: "reply",
        text: "Partial",
        channel: "final",
      }),
      row(8, "assistant.message", {
        message: "reply",
        text: "private",
        interrupted: true,
      }),
      row(9, "turn.failed", { reason, message: "private" }),
      row(10, "turn.idle"),
    ]);
    assert.doesNotMatch(JSON.stringify(drafts), /private/);
    const { run, rows } = replay(drafts);
    assert.equal(run.status, status);
    assert.deepEqual(
      rows.map((e) => [e.text, e.status]),
      [
        ["Run", "complete"],
        ["Public", "complete"],
        ["Partial", "interrupted"],
      ],
    );
  }
});

test("MRI task lifecycle uses a separate host revision and links to an authorized origin", () => {
  const task = {
    project: "p",
    origin_session: "s",
    session: "work",
    title: "Test",
    id: "job",
    request: { text: "private" },
    pendingInput: { question: "private" },
    error: "private",
    status: "running",
    revision: 1,
  };
  const ctx = {
    projectId: "p",
    sessionId: "s",
    revision: 1,
    originRunId: "r",
    originMessageId: "mri:user",
  };
  assert.throws(
    () =>
      projectMriTask(task, {
        ...ctx,
        originMessageId: undefined,
        originRunId: undefined,
      }),
    /origin/,
  );
  assert.deepEqual(projectMriTask(task, { ...ctx, projectId: "other" }), []);
  assert.deepEqual(projectMriTask(task, { ...ctx, sessionId: "other" }), []);
  assert.equal(
    projectMriTask(task, {
      ...ctx,
      sessionId: "work",
      originMessageId: undefined,
    })[0].type,
    "task.linked",
  );
  const snapshots = [
    "running",
    "waiting_input",
    "queued",
    "running",
    "completed",
  ].flatMap((status, i) =>
    projectMriTask(
      { ...task, status, revision: i < 2 ? 1 : 2 },
      { ...ctx, revision: i + 1, linked: i > 0 },
    ),
  );
  assert.doesNotMatch(JSON.stringify(snapshots), /private/);
  assert.equal(snapshots[1].data.status, "waiting_input");
  assert.equal(snapshots[1].runId, null);
  const { rows } = replay([...project([user, started, done]), ...snapshots]);
  const [card] = rows.filter((e) => e.kind === "task");
  assert.equal(card.value.revision, 5);
  assert.equal(card.value.status, "succeeded");
  assert.equal(card.value.originRunId, "r");
});
