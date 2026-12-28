import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { createSSRApp, h as v } from "vue";
import { renderToString } from "vue/server-renderer";
import * as react from "@shiluyuan/agent-ui-kit/react";
import * as vue from "@shiluyuan/agent-ui-kit/vue";
import {
  createProductProfile,
  uiEventProfiles,
  selectTimeline,
  selectCoreSql,
  replayEvents,
  processDuration,
} from "@shiluyuan/agent-ui-kit/core";
import {
  createAgUiAdapter,
  agUiEventTypes,
  applyAgUiPatch,
  reconcileAgUiMessages,
} from "@shiluyuan/agent-ui-kit/adapters/ag-ui";

const profile = createProductProfile({ events: "workbench" });
const stateOf = (...rows) =>
  replayEvents(
    "s",
    rows.map(([type, data, runId = "r"], i) => ({
      version: 1,
      sequence: i + 1,
      id: "e" + i,
      sessionId: "s",
      createdAt: new Date(1700000000000 + i * 123).toISOString(),
      type,
      data,
      runId,
    })),
  );
const start = ["run.started", {}],
  end = ["run.status", { status: "succeeded" }];
const summary = [
  "reasoning.completed",
  { messageId: "m", text: "检索指标口径", visibility: "public-summary" },
];
const tool = [
  "tool.started",
  { name: "run_sql", callId: "q", input: { token: "SENSITIVE" } },
];
const result = [
  "tool.completed",
  { callId: "q", status: "succeeded", output: "SENSITIVE" },
];
const answer = [
  "message.completed",
  { role: "assistant", messageId: "a", text: "正文" },
];
const receipt = {
  sessionId: "s",
  runId: "r",
  callId: "q",
  statementId: "st",
  purpose: "查询汇总",
  supportsAnswer: true,
  executedSql: "SELECT count(*)\nFROM cases WHERE name = '<script>'",
};
test("profiles cover all wire names, reject typos and preserve actionable prompts", () => {
  const schema = JSON.parse(
    readFileSync(
      new URL("../docs/contracts/ui-event.schema.json", import.meta.url),
    ),
  );
  assert.deepEqual(
    [...uiEventProfiles.all].sort(),
    schema.properties.type.enum.sort(),
  );
  assert.deepEqual(
    Object.values(uiEventProfiles).map((a) => a.length),
    [10, 20, 31, 33],
  );
  assert.throws(() => createProductProfile({ include: ["bad"] }));
  assert.throws(() => createProductProfile({ events: "constructor" }));
  const custom = createProductProfile({
    events: ["tool.started", "tool.completed"],
    exclude: ["tool.completed"],
  });
  assert.ok(custom.accepts({ type: "tool.started" }));
  assert.equal(custom.accepts({ type: "tool.completed" }), false);
  const prompt = [
    "approval.requested",
    {
      requestId: "p",
      title: "继续",
      options: [{ id: "yes", scope: "once", effect: "allow", label: "批准" }],
    },
  ];
  const state = stateOf(start, summary, tool, prompt);
  assert.deepEqual(
    selectTimeline(state, custom.ui).rows.map((r) => r.entry.kind),
    ["tool", "approval"],
  );
  assert.equal(
    selectTimeline(
      state,
      createProductProfile({ events: [], display: { approvals: "host" } }).ui,
    ).inbox.length,
    1,
  );
  assert.equal(state.entries.size, 3);
});
test("reasoning alone, failed tools, separated answer, manual disclosure defaults and timing scope", async () => {
  const timing = {
    sessionId: "s",
    runId: "r",
    durationMs: 41900,
    spans: [{ kind: "reasoning", id: "m", durationMs: 2100 }],
  };
  for (const [state, pattern, reject] of [
    [stateOf(start, summary, end), /思考了 2.1 秒/, /执行过程/],
    [stateOf(start, summary, tool), /执行过程/, /SENSITIVE/],
    [
      stateOf(
        start,
        summary,
        tool,
        ["tool.completed", { callId: "q", status: "failed" }],
        answer,
        end,
      ),
      /1 项异常/,
      /SENSITIVE|检索指标口径/,
    ],
  ]) {
    const p = { state, timing, runId: "r" };
    for (const body of [
      html(h(react.ProcessTimeline, p)),
      await renderToString(
        createSSRApp(() => v(vue.ProcessTimeline, { process: p })),
      ),
    ]) {
      assert.match(body, pattern);
      assert.doesNotMatch(body, reject);
    }
  }
  const state = stateOf(start, summary, tool, result, answer, end);
  const body = html(
    h(
      react.AgentUI,
      profile.ui,
      h(react.Conversation, { state, timingForRun: () => timing }),
    ),
  );
  assert.match(body, /总耗时 41.9 秒/);
  assert.match(body, /正文/);
  assert.doesNotMatch(body, /SENSITIVE/);
  assert.doesNotMatch(
    html(
      h(react.ProcessTimeline, {
        state,
        runId: "r",
        timing: { ...timing, sessionId: "foreign" },
      }),
    ),
    /总耗时/,
  );
  assert.equal(processDuration(null), undefined);
  assert.equal(processDuration(-1), undefined);
  assert.equal(processDuration(0), "0 ms");
});
test("only linked successful query receipts appear once; SQL is inert text", async () => {
  const state = stateOf(start, tool, result, answer, end);
  const p = {
    state,
    runId: "r",
    records: [
      receipt,
      receipt,
      ...[
        { sessionId: "bad" },
        { supportsAnswer: false },
        { runId: "other" },
        { callId: "missing" },
      ].map((x) => ({ ...receipt, ...x })),
    ],
  };
  assert.deepEqual(selectCoreSql(p), [receipt]);
  assert.deepEqual(
    selectCoreSql({
      ...p,
      state: stateOf(
        start,
        tool,
        ["tool.completed", { callId: "q", status: "failed" }],
        end,
      ),
    }),
    [],
  );
  assert.deepEqual(
    selectCoreSql({ ...p, state: stateOf(start, tool, result) }),
    [],
  );
  for (const body of [
    html(h(react.ExecutionEvidence, p)),
    await renderToString(
      createSSRApp(() => v(vue.ExecutionEvidence, { evidence: p })),
    ),
  ]) {
    assert.match(body, /核心 SQL（1）/);
    assert.match(body, /auk-keyword/);
    assert.doesNotMatch(body, /<script>|前往查询台/);
  }
});
test("AG-UI root state, atomic patch, message ownership and step pairing", () => {
  let updates = [],
    snapshots = [];
  const a = createAgUiAdapter({
    steps: true,
    initialState: () => ({ a: [1] }),
    onState: (v, r) => updates.push([r, v]),
    onMessages: (m) => snapshots.push(m),
  });
  a({ type: "RUN_STARTED", runId: "r" });
  a({
    type: "STATE_DELTA",
    subagentRunId: "x",
    delta: [{ op: "add", path: "/a/-", value: 2 }],
  });
  assert.deepEqual(updates[0], ["r", { a: [1, 2] }]);
  assert.throws(() =>
    a({
      type: "STATE_DELTA",
      delta: [
        { op: "replace", path: "/a", value: 5 },
        { op: "remove", path: "/missing" },
      ],
    }),
  );
  a({ type: "STATE_DELTA", delta: [{ op: "add", path: "/b", value: 1 }] });
  assert.deepEqual(updates[1], ["r", { a: [1, 2], b: 1 }]);
  assert.throws(() =>
    applyAgUiPatch({}, [{ op: "add", path: "/__proto__/x", value: true }]),
  );
  a({ type: "STATE_SNAPSHOT", snapshot: { ok: true } });
  assert.deepEqual(updates[2][1], { ok: true });
  const local = [
    { id: "a", role: "user" },
    { id: "b", role: "activity" },
    { id: "c", role: "reasoning" },
    { id: "d", role: "assistant" },
  ];
  a({
    type: "MESSAGES_SNAPSHOT",
    messages: [
      { id: "d", role: "assistant", content: "new" },
      { id: "e", role: "reasoning" },
    ],
  });
  assert.deepEqual(
    reconcileAgUiMessages(local, snapshots[0]).map((m) => m.id),
    ["b", "d", "e"],
  );
  assert.throws(() => reconcileAgUiMessages(local, [local[0], local[0]]));
  const x = a({ type: "STEP_STARTED", stepName: "找表" })[0],
    y = a({ type: "STEP_FINISHED", stepName: "找表" })[0];
  assert.equal(x.data.activityId, y.data.activityId);
  assert.equal(y.data.revision, 2);
  assert.throws(() => a({ type: "STEP_FINISHED", stepName: "unknown" }));
});
test("AG-UI private chunks and encrypted values stay out of extension hooks; omitted child tags stay scoped", () => {
  assert.equal(new Set(agUiEventTypes).size, 31);
  const a = createAgUiAdapter({
    publicSummaries: true,
    extension: () => {
      throw Error("extension leak");
    },
  });
  a({ type: "RUN_STARTED", runId: "r" });
  assert.deepEqual(
    a({ type: "REASONING_ENCRYPTED_VALUE", encryptedValue: "secret" }),
    [],
  );
  assert.deepEqual(
    a({
      type: "REASONING_MESSAGE_CHUNK",
      messageId: "m",
      delta: "hidden",
      visibility: "private",
    }),
    [],
  );
  a({ type: "SUBAGENT_STARTED", subagentRunId: "child", name: "test" });
  a({ type: "REASONING_START", messageId: "span", subagentRunId: "child" });
  a({
    type: "REASONING_MESSAGE_CHUNK",
    messageId: "m",
    delta: "public",
    subagentRunId: "child",
  });
  assert.equal(
    a({ type: "REASONING_MESSAGE_CHUNK", delta: " ok" })[0].runId,
    "child",
  );
  const done = a({
    type: "REASONING_END",
    messageId: "span",
    subagentRunId: "child",
  })[0];
  assert.equal(done.data.text, "public ok");
  assert.equal(done.type, "reasoning.completed");
  a({
    type: "TEXT_MESSAGE_START",
    messageId: "child-m",
    subagentRunId: "child",
  });
  assert.throws(() =>
    a({
      type: "TEXT_MESSAGE_CONTENT",
      messageId: "child-m",
      subagentRunId: "foreign",
      delta: "x",
    }),
  );
  assert.equal(
    a({ type: "TEXT_MESSAGE_CONTENT", messageId: "child-m", delta: "z" })[0]
      .runId,
    "child",
  );
});
test("private starts protect continuation frames and explicit ends consume compressed messages once", () => {
  const a = createAgUiAdapter({ publicSummaries: true });
  a({ type: "RUN_STARTED", runId: "r" });
  for (const frame of [
    {
      type: "REASONING_MESSAGE_START",
      messageId: "x",
      visibility: "private",
      subagentRunId: "child",
    },
    { type: "REASONING_MESSAGE_CONTENT", messageId: "x", delta: "hidden" },
    {
      type: "REASONING_MESSAGE_CHUNK",
      messageId: "y",
      visibility: "private",
      delta: "hidden",
    },
    { type: "REASONING_MESSAGE_CHUNK", delta: "hidden" },
  ])
    assert.deepEqual(a(frame), []);
  a({ type: "TEXT_MESSAGE_CHUNK", messageId: "a", delta: "shown" });
  assert.equal(
    a({ type: "TEXT_MESSAGE_END", messageId: "a" })[0].data.text,
    "shown",
  );
  assert.deepEqual(
    a({ type: "RUN_FINISHED" }).map((e) => e.type),
    ["run.status"],
  );
});

test("adaptive React and Vue traces follow actual activities without inventing calls or reasoning", async () => {
  const snapshot = ["activity.snapshot", {
    activityId: "dsh-step-1:1", revision: 1, title: "查看目录", status: "running", kind: "step",
    steps: [{ id: "dsh-step-1:1", label: "查看目录", status: "running" }],
  }];
  const finished = ["activity.delta", {
    activityId: "dsh-step-1:1", baseRevision: 1, revision: 2,
    changes: { status: "interrupted", steps: [{ id: "dsh-step-1:1", label: "查看目录", status: "cancelled" }] },
  }];
  const child = ["delegation.observed", { nativeChildId: "private-id", phase: "ended", status: "succeeded" }];
  const live = stateOf(start, snapshot, child);
  const closed = stateOf(start, snapshot, child, finished, answer, ["run.status", { status: "interrupted" }]);
  const { rows } = selectTimeline(closed, profile.ui);
  assert.deepEqual(rows.map(row => row.kind), ["process", "entry"]);
  assert.deepEqual(rows[0].entries.map(entry => entry.kind), ["activity", "delegation"]);
  for (const [state, settings, open] of [
    [live, {}, true], [closed, {}, false], [closed, { collapseOnComplete: false }, true],
  ]) {
    const p = { state, runId: "r", ...settings };
    for (const body of [
      html(h(react.ProcessTimeline, p)),
      await renderToString(createSSRApp(() => v(vue.ProcessTimeline, { process: p }))),
    ]) {
      assert.match(body, /执行过程/);
      assert.match(body, /2 项活动/);
      assert.doesNotMatch(body, /次调用|思考|private-id|正文/);
      assert.equal(body.includes("查看目录"), open);
      if (state === closed) {
        assert.match(body, /1 项异常/);
        if (open) {
          assert.match(body, /已中断/);
          assert.match(body, /已取消/);
          assert.doesNotMatch(body, /执行中/);
        }
      }
    }
  }
  const compact = html(h(react.AgentUI, profile.ui, h(react.Conversation, { state: closed })));
  assert.match(compact, /正文/);
  assert.doesNotMatch(compact, /查看目录|private-id/);
});
