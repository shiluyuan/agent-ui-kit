import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyEvents,
  createCheckpoint,
  restoreCheckpoint,
  replayEvents,
  ResyncRequired,
  watchConversation,
} from "../dist/core/index.js";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import { AgentUI, Conversation, zhCN } from "../dist/react/index.js";

const time = "2026-11-30T00:00:00Z",
  id = "room";
const seal = (drafts) =>
  drafts.map(([type, data, runId = "chat"], i) => ({
    type,
    data,
    runId,
    sessionId: id,
    id: "e" + i,
    sequence: i + 1,
    version: 1,
    createdAt: time,
  }));
const view = (s, props = {}) =>
  renderToStaticMarkup(
    React.createElement(
      AgentUI,
      { labels: zhCN },
      React.createElement(Conversation, { state: s, ...props }),
    ),
  );
const comparable = (s) =>
  JSON.parse(JSON.stringify([[...s.runs], [...s.entries]]));
const fact = (type, data) => ({
  eventVersion: 1,
  executionId: "x",
  epoch: "1",
  sessionId: id,
  scope: "run",
  runId: "chat",
  runtimeSequence: "1",
  type,
  data,
});
test("cumulative snapshots replace text, final content wins, and two jobs remain beside their originating message", () => {
  const msg = { messageId: "origin", role: "assistant" };
  const job = (taskId) => ({
    taskId,
    title: "Task " + taskId,
    status: "queued",
    revision: 1,
    originRunId: "chat",
    originMessageId: "origin",
    requestedRevision: 1,
    appliedRevision: 0,
  });
  const rows = seal([
    ["run.started", { agentId: "bot-A" }],
    ["message.snapshot", { ...msg, text: "你" }],
    ["message.snapshot", { ...msg, text: "你好" }],
    ["message.snapshot", { ...msg, text: "新稿" }],
    ["message.completed", { ...msg, text: "正文", phase: "final_answer" }],
    ["message.completed", { messageId: "next", role: "user", text: "继续聊" }],
    ["task.linked", job("one")],
    ["task.linked", job("two")],
    ["run.status", { status: "succeeded" }],
    [
      "task.updated",
      {
        taskId: "one",
        title: "Task one",
        status: "waiting_input",
        revision: 2,
      },
      null,
    ],
    [
      "task.updated",
      {
        taskId: "two",
        title: "Task two",
        status: "cancelling",
        revision: 2,
        requestedRevision: 2,
      },
      null,
    ],
    [
      "task.updated",
      { taskId: "two", title: "Task two", status: "cancelled", revision: 3 },
      null,
    ],
  ]);
  assert.equal(
    [...replayEvents(id, rows.slice(0, 3)).entries.values()][0].text,
    "你好",
  );
  assert.equal(
    [...replayEvents(id, rows.slice(0, 4)).entries.values()][0].text,
    "新稿",
  );
  const s = replayEvents(id, rows),
    html = view(s);
  assert.ok(
    html.indexOf("正文") < html.indexOf("Task one") &&
      html.indexOf("Task two") < html.indexOf("继续聊"),
  );
  const jobs = [...s.entries.values()].filter((e) => e.kind === "task");
  assert.deepEqual(
    jobs.map((e) => [
      e.value.originMessageId,
      e.value.requestedRevision,
      e.value.appliedRevision,
      e.value.status,
    ]),
    [
      ["origin", 1, 0, "waiting_input"],
      ["origin", 2, 0, "cancelled"],
    ],
  );
  assert.deepEqual(
    comparable(restoreCheckpoint(id, createCheckpoint(s))),
    comparable(s),
  );
  assert.equal(applyEvents(s, rows), s);
  assert.throws(() =>
    applyEvents(s, [{ ...rows[2], id: "late", sequence: 50 }]),
  );
});
test("channel failures before any content show a localized terminal reason without upstream messages", () => {
  const diag = projectKernelEvent(
    fact("diagnostic", {
      severity: "error",
      code: "claude.authentication_failed",
      message: "private provider diagnostic",
    }),
  )[0];
  const end = projectKernelEvent(
    fact("run.closed", {
      outcome: "failed",
      cleanup: "confirmed",
      reason: "private backend detail",
    }),
  )[0];
  assert.deepEqual(
    projectKernelEvent(
      fact("diagnostic", {
        severity: "error",
        code: "unknown.error",
        message: "sensitive",
      }),
    ),
    [],
  );
  const rows = seal([
      [diag.type, diag.data],
      [end.type, end.data],
    ]),
    live = view(replayEvents(id, rows.slice(0, 1)));
  assert.ok(!live.includes('role="alert"'));
  const html = view(replayEvents(id, rows));
  assert.ok(html.includes(zhCN.authFailed));
  assert.ok(!html.includes(zhCN.empty) && !html.includes("private"));
  assert.ok(
    view(
      replayEvents(id, seal([["run.status", { status: "interrupted" }]])),
    ).includes(zhCN.interrupted),
  );
});
for (const name of [
  "background",
  "conversation",
  "optional-families",
  "workspace",
])
  test("checkpoint restores each intermediate state of " + name, () => {
    const rows = readFileSync(
      new URL("../docs/examples/" + name + ".jsonl", import.meta.url),
      "utf8",
    )
      .trim()
      .split("\n")
      .map(JSON.parse);
    for (let n = 1; n <= rows.length; n++) {
      const s = replayEvents(rows[0].sessionId, rows.slice(0, n)),
        replica = restoreCheckpoint(
          s.sessionId,
          JSON.parse(JSON.stringify(createCheckpoint(s))),
        );
      assert.deepEqual(comparable(replica), comparable(s));
      assert.equal(applyEvents(replica, [rows[n - 1]]), replica);
      assert.deepEqual(
        comparable(applyEvents(replica, rows.slice(n))),
        comparable(replayEvents(s.sessionId, rows)),
      );
    }
  });
test("compact history is bounded, validates input and resumes live from its cursor", async () => {
  const rows = seal(
    Array.from({ length: 1500 }, () => [
      "message.delta",
      { role: "assistant", messageId: "one", text: "a" },
    ]),
  );
  const c = createCheckpoint(replayEvents(id, rows));
  assert.equal(c.rows.length, 1);
  assert.ok(c.recent.length <= 256);
  const s = restoreCheckpoint(id, c);
  assert.throws(() => applyEvents(s, [rows[0]]), ResyncRequired);
  assert.equal(applyEvents(s, [rows.at(-1)]), s);
  assert.throws(() => restoreCheckpoint("other", c), ResyncRequired);
  assert.throws(
    () => restoreCheckpoint(id, { ...c, rows: [{}] }),
    ResyncRequired,
  );
  const corrupted = { ...c, recent: [{ ...rows.at(-1), sequence: 9999 }] };
  assert.throws(() => restoreCheckpoint(id, corrupted), ResyncRequired);
  await new Promise((done, reject) => {
    let stop;
    const timer = setTimeout(() => reject(Error("checkpoint timeout")), 2000);
    stop = watchConversation(
      id,
      {
        initialSnapshot: true,
        async readSnapshot() {
          return { checkpoint: c, cursor: "resume" };
        },
        async readPage(cursor) {
          assert.equal(cursor, "resume");
          return { events: [], nextCursor: cursor };
        },
        subscribe(cursor) {
          assert.equal(cursor, "resume");
          return () => {};
        },
      },
      (v) => {
        if (v.connection === "connected") {
          assert.equal(v.state.sequence, 1500);
          clearTimeout(timer);
          queueMicrotask(() => {
            stop();
            done();
          });
        }
      },
    );
  });
});
test("child observations and delivery receipts keep native identity and opt-in presentation", () => {
  const drafts = [
    fact("delegation.observed", {
      nativeChildId: "child-A",
      phase: "updated",
      status: "running",
    }),
    fact("delegation.observed", {
      nativeChildId: "child-A",
      phase: "ended",
      status: "succeeded",
    }),
    fact("input.receipt", {
      nativeTurnId: "t",
      clientRequestId: "c",
      state: "accepted",
    }),
  ].flatMap(projectKernelEvent);
  const s = replayEvents(id, seal(drafts.map((d) => [d.type, d.data]))),
    html = view(s, { display: { inputReceipts: "summary" } });
  assert.equal(s.entries.size, 2);
  assert.equal(s.runs.size, 0);
  assert.ok(html.includes("child-A") && html.includes(zhCN.accepted));
  assert.ok(!view(s, { display: { subagents: "hidden" } }).includes("child-A"));
});
test("SQLite atomically records per-execution facts, host task cards and idempotent tool receipts", async (t) => {
  let Sql;
  try {
    Sql = (await import("node:sqlite")).DatabaseSync;
  } catch {
    t.skip("Node 24 SQLite host example");
    return;
  }
  const { openJournal } = await import("../examples/sqlite-host.mjs");
  const db = new Sql(":memory:");
  t.after(() => db.close());
  const j = openJournal(db);
  j.commitFact(
    fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Hi",
    }),
  );
  j.commitFact(
    fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Hi",
    }),
  );
  assert.throws(
    () =>
      j.commitFact(
        fact("message.completed", {
          messageId: "m",
          role: "assistant",
          text: "Bye",
        }),
      ),
    /Conflicting/,
  );
  j.commitFact({
    ...fact("message.completed", {
      messageId: "m",
      role: "assistant",
      text: "Other",
    }),
    executionId: "x2",
    sessionId: "other",
  });
  const p = {
    executionId: "x",
    epoch: "1",
    callId: "c",
    tool: "create_job",
    operationId: '["x","1","c"]',
    input: {},
  };
  const effect = (_db, emit) => {
    emit({
      runId: "chat",
      type: "task.linked",
      data: {
        taskId: "j",
        originRunId: "chat",
        originMessageId: "m",
        title: "Job",
        status: "queued",
        revision: 1,
      },
    });
    return { status: "succeeded", output: "j" };
  };
  assert.throws(() =>
    j.applyTool(id, p, (db, emit) => {
      effect(db, emit);
      throw Error("rollback");
    }),
  );
  assert.equal(j.readPage(id).events.length, 1);
  assert.deepEqual(
    j.applyTool(id, p, effect),
    j.applyTool(id, p, () => {
      throw Error("duplicate");
    }),
  );
  assert.throws(
    () => j.applyTool(id, { ...p, input: { other: 1 } }, effect),
    /Conflicting/,
  );
  assert.equal(j.readPage(id).events.length, 2);
  assert.equal(j.readPage("other").events.length, 1);
  const snap = j.snapshot(id);
  assert.equal(restoreCheckpoint(id, snap.checkpoint).entries.size, 2);
});
test("project Ark source payloads using per-bot runs and the source outbox revision", async () => {
  const { projectArk } = await import("../examples/ark-events.mjs");
  const job = {
      id: "j",
      title: "File",
      status: "queued",
      progress: "ok",
      revision: 1,
      appliedRevision: 0,
    },
    drafts = [];
  function add(type, payload, runId) {
    drafts.push(
      ...projectArk(type, payload, {
        runId,
        originRunId: "a",
        sourceSequence: drafts.length + 1,
      }),
    );
  }
  add("run.started", { botId: "bot-A" }, "a");
  add("run.started", { botId: "bot-B" }, "b");
  for (const text of ["你", "你好"])
    add(
      "message.delta",
      { messageId: "m", role: "assistant", content: text },
      "a",
    );
  add(
    "message.committed",
    {
      message: {
        id: "accepted:j",
        role: "assistant",
        content: "Receiving job",
      },
    },
    null,
  );
  add("job.created", { job }, "a");
  add(
    "message.committed",
    { message: { id: "later", role: "user", content: "Later chat" } },
    null,
  );
  add("job.updated", { job: { ...job, status: "running" } });
  add("job.updated", { job: { ...job, status: "waiting_input" } });
  const s = replayEvents(
      id,
      seal(drafts.map((x) => [x.type, x.data, x.runId])),
    ),
    html = view(s);
  assert.equal(s.runs.get("b").meta.agentId, "bot-B");
  assert.ok(html.includes("你好") && !html.includes("你你好"));
  assert.ok(
    html.indexOf("Receiving job") < html.indexOf("File") &&
      html.indexOf("File") < html.indexOf("Later chat"),
  );
});

test("workspace patches, command output and engine options project, replay and render independently", async () => {
  const rows = seal([
    ["run.started", { engine: "acp-v1" }],
    ["run.capabilities", { enabled: ["file-diffs", "session-options"] }],
    [
      "run.options",
      { modes: [{ id: "review", label: "Review" }], currentModeId: "review" },
    ],
    ["run.options", { commands: [{ id: "info", label: "Info" }] }],
    [
      "diff.updated",
      {
        changeId: "change",
        path: "note",
        oldText: "old",
        newText: "new",
        truncated: false,
      },
    ],
    [
      "diff.updated",
      {
        changeId: "change",
        path: "note",
        patch: "@@ next patch @@",
        truncated: false,
      },
    ],
    [
      "terminal.output",
      { terminalId: "cmd", text: "obsolete", mode: "delta", truncated: false },
    ],
    [
      "terminal.output",
      {
        terminalId: "cmd",
        text: "final command output",
        mode: "snapshot",
        truncated: false,
      },
    ],
    ["run.status", { status: "succeeded" }],
  ]);
  for (const e of rows.slice(1, -1)) {
    const mapped = projectKernelEvent(
      fact(
        e.type === "run.capabilities" ? "capabilities.updated" : e.type,
        e.data,
      ),
    );
    assert.deepEqual(mapped, [{ runId: "chat", type: e.type, data: e.data }]);
  }
  const state = replayEvents(id, rows);
  assert.deepEqual(
    comparable(restoreCheckpoint(id, createCheckpoint(state))),
    comparable(state),
  );
  const run = state.runs.get("chat");
  assert.equal(run.options.currentModeId, "review");
  assert.equal(run.options.commands[0].id, "info");
  assert.doesNotMatch(view(state), /next patch|final command output/);
  assert.match(
    view(state, { display: { diffs: "summary", terminal: "detailed" } }),
    /next patch/,
  );
  assert.match(
    view(state, { display: { diffs: "hidden", terminal: "detailed" } }),
    /final command output/,
  );
  const terminal = rows.at(-2);
  assert.throws(
    () => applyEvents(state, [{ ...terminal, id: "late", sequence: 20 }]),
    /after closure/,
  );
  const growing = seal([
    [
      "terminal.output",
      {
        terminalId: "cmd",
        text: "😀".repeat(32768),
        mode: "snapshot",
        truncated: false,
      },
    ],
    [
      "terminal.output",
      { terminalId: "cmd", text: "x", mode: "delta", truncated: false },
    ],
  ]);
  const tail = [...replayEvents(id, growing).entries.values()][0].value;
  assert.ok(
    tail.truncated && tail.text.endsWith("x") && tail.text.isWellFormed(),
  );
  const { RunOptions } = await import("../dist/react/index.js");
  const options = { ...run.options, models: [{ id: "m", label: "Model A" }] };
  const render = (props) =>
    renderToStaticMarkup(
      React.createElement(RunOptions, { options, ...props }),
    );
  assert.doesNotMatch(render({}), /select|button/);
  assert.match(render({ onModeChange() {}, onCommand() {} }), /Review/);
  assert.doesNotMatch(render({ onCommand() {} }), /select/);
});

test("OpenMausBot projection honors item identity and whole output and omits private, synthetic and unauthorized data", async () => {
  const { projectMausEvent } = await import("../dist/adapters/openmausbot.js");
  const context = { runId: "chat", messageId: "reply" };
  const frames = [
    { type: "turn.started", provider: "grok" },
    { type: "content.delta", streamKind: "assistant_text", delta: "partial" },
    {
      type: "item.started",
      itemId: "tool",
      itemType: "tool",
      title: "Build",
      input: "private",
    },
    { type: "item.output", itemId: "tool", itemType: "tool", text: "part" },
    {
      type: "item.output",
      itemId: "tool",
      itemType: "tool",
      text: "whole result",
      whole: true,
    },
    {
      type: "item.completed",
      itemId: "tool",
      itemType: "tool",
      ok: true,
      output: "internal",
    },
    {
      type: "item.completed",
      itemId: "reply",
      itemType: "assistant_text",
      text: "answer",
    },
    { type: "turn.completed", ok: true },
  ];
  const projected = frames.flatMap((f) =>
    projectMausEvent(
      { ...f, raw: { payload: "private" } },
      { ...context, publishCommandOutput: true },
    ),
  );
  const state = replayEvents(
    id,
    seal(projected.map((e) => [e.type, e.data, e.runId])),
  );
  assert.equal(state.runs.get("chat").status, "succeeded");
  assert.deepEqual(
    [...state.entries.values()]
      .filter((e) => e.kind === "message")
      .map((e) => e.text),
    ["answer"],
  );
  assert.equal(
    [...state.entries.values()].find((e) => e.kind === "terminal").value.text,
    "whole result",
  );
  assert.doesNotMatch(JSON.stringify(projected), /private|internal/);
  assert.deepEqual(
    projectMausEvent(
      { type: "turn.completed", synthetic: true, ok: false },
      context,
    ),
    [{ type: "run.status", runId: "chat", data: { status: "failed" } }],
  );
  assert.deepEqual(projectMausEvent(frames[4], context), []);
  assert.deepEqual(
    projectMausEvent({ ...frames[1], synthetic: true }, context),
    [],
  );
  assert.deepEqual(
    projectMausEvent({ ...frames[1], streamKind: "reasoning_text" }, context),
    [],
  );
});

test("OpenMausBot cancellation settles only the stopped turn and survives replay", async () => {
  const { projectMausEvent } = await import("../dist/adapters/openmausbot.js");
  for (const ok of [true, false]) {
    const [end] = projectMausEvent(
      { type: "turn.completed", ok, stopReason: "cancelled" }, { runId: "a" },
    );
    const frames = seal([
      ["run.started", {}, "a"], ["run.started", {}, "b"],
      ["message.delta", { messageId: "m", role: "assistant", text: "partial" }, "a"],
      ["tool.started", { callId: "tool", name: "Read" }, "a"],
      ["tool.started", { callId: "tool", name: "Read" }, "b"],
      ["approval.requested", { requestId: "q", title: "Continue?", options: [
        { id: "yes", label: "Allow", effect: "allow", scope: "once" },
      ] }, "a"],
      [end.type, end.data, end.runId],
    ]);
    const live = replayEvents(id, frames);
    for (const state of [live, restoreCheckpoint(id, createCheckpoint(live))]) {
      assert.equal(state.runs.get("a").status, "cancelled");
      assert.equal(state.runs.get("b").status, "running");
      const entries = [...state.entries.values()];
      assert.deepEqual(entries.map(e => e.status), ["interrupted", "unknown", "running", "expired"]);
      assert.equal(entries[0].text, "partial");
    }
  }
});

test("binding timeouts and access states have distinct localized messages", () => {
  for (const stage of ["process", "session"]) {
    const draft = projectKernelEvent(
      fact("run.closed", {
        outcome: "interrupted",
        cleanup: "confirmed",
        reason: "host acknowledgement timed out: runtime." + stage + "_bound",
      }),
    )[0];
    assert.equal(draft.data.code, "runtime." + stage + "_ack_timeout");
    assert.ok(
      view(replayEvents(id, seal([[draft.type, draft.data]]))).includes(
        zhCN.bindingTimeout,
      ),
    );
  }
  const state = replayEvents(id, []);
  for (const [connection, label] of [
    ["forbidden", zhCN.forbidden],
    ["authentication-required", zhCN.loginRequired],
  ])
    assert.ok(view(state, { connection }).includes(label));
});
test("a task may originate at a session message and retains its anchor through checkpoint restore", () => {
  const base = {
    taskId: "job",
    title: "Run analysis",
    revision: 1,
    status: "queued",
  };
  const rows = seal([
    [
      "message.completed",
      { messageId: "accept", role: "assistant", text: "Received task" },
      null,
    ],
    ["task.linked", { ...base, originMessageId: "accept" }, null],
    ["task.updated", { ...base, revision: 2, status: "running" }, null],
  ]);
  const state = replayEvents(id, rows),
    restored = restoreCheckpoint(id, createCheckpoint(state));
  assert.deepEqual(comparable(restored), comparable(state));
  assert.ok(view(restored).includes("Run analysis"));
  assert.throws(() => replayEvents(id, seal([["task.linked", base, null]])));
});

test("Ark emits only persisted artifact identity, version and task ownership", async () => {
  const { projectArk } = await import("../examples/ark-events.mjs");
  const draft = projectArk(
    "artifact.version.ready",
    {
      artifact: {
        id: "file",
        currentVersion: 2,
        name: "report.md",
        mimeType: "text/markdown",
        jobId: "job",
        privatePath: "/host/private",
      },
    },
    { runId: null },
  );
  assert.deepEqual(draft, [
    {
      type: "artifact.saved",
      runId: null,
      data: {
        artifactId: "file",
        version: 2,
        title: "report.md",
        mediaType: "text/markdown",
        taskId: "job",
      },
    },
  ]);
});
