import assert from "node:assert/strict";
import test from "node:test";
import { applyEvents, createCheckpoint, restoreCheckpoint, replayEvents } from "../dist/core/index.js";
import { zhCN } from "../dist/react/index.js";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import { id, seal, view, comparable, fact } from "./support/scenario.mjs";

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
