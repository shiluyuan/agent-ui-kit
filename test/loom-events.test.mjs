import assert from "node:assert/strict";
import test from "node:test";
import {
  createLoomSteerControl,
  projectLoomEvent,
} from "@shiluyuan/agent-ui-kit/adapters/loom";
import { applyEvents, createConversation } from "@shiluyuan/agent-ui-kit/core";

const scope = { organizationId: "org", taskId: "task", runId: "run" };

test("Loom steer controls preserve the turn, exact text and idempotency key", async () => {
  const calls = [];
  const control = createLoomSteerControl("bound-turn", async (...args) => {
    calls.push(args);
    return { state: "accepted" };
  });
  assert.equal(await control("message", "exact text"), undefined);
  assert.deepEqual(calls, [["bound-turn", "exact text", "message"]]);
  assert.throws(() => createLoomSteerControl(" ", control), /turn ID/);
});

test("Loom steer controls never confirm rejection, connection loss or a provisional response", async () => {
  for (const response of [
    "rejected",
    "unconfirmed",
    "submitted",
    "transport",
  ]) {
    let attempts = 0;
    const control = createLoomSteerControl("turn", async () => {
      attempts++;
      if (response === "transport")
        throw Object.assign(Error("private error"), { rejected: true });
      return { state: response };
    });
    await assert.rejects(control("id", "body"), (error) => {
      assert.equal(error.rejected === true, response === "rejected");
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(attempts, 1);
  }
});
const row = (type, payload, sequence = 1) => ({
  id: "source-" + sequence,
  sequence: String(sequence),
  run_id: "run",
  type,
  payload,
});
function replay(rows, context = scope) {
  const drafts = rows.flatMap((e) => projectLoomEvent(e, context));
  const events = drafts.map((draft, i) => ({
    ...draft,
    id: "public-" + i,
    sequence: i + 1,
    sessionId: "session",
    createdAt: "2026-01-01T00:00:00Z",
    version: 1,
  }));
  const state = applyEvents(createConversation("session"), events);
  return { run: state.runs.get("run"), entries: [...state.entries.values()] };
}

test("Loom REST, SSE and Tasks.emit agree, rejecting mismatched owners and unsafe cursors", () => {
  const page = row("message.delta", { text: "part" });
  const live = { ...page, task_id: "task", organization_id: "org" };
  const { run_id, ...event } = page;
  const local = { ...event, ...scope, sequence: 1 };
  for (const e of [page, live, local]) {
    assert.deepEqual(projectLoomEvent(e, scope), projectLoomEvent(page, scope));
  }
  for (const e of [
    event,
    { ...live, task_id: "other" },
    { ...live, organization_id: "other" },
    { ...live, run_id: "other" },
    { ...local, runId: "other" },
    { ...local, taskId: "other" },
    { ...local, organizationId: "other" },
    { ...live, runId: "other" },
  ])
    assert.deepEqual(projectLoomEvent(e, scope), []);
  for (const sequence of ["9007199254740993", "1.5", 0, -1, "1e3"]) {
    assert.throws(
      () => projectLoomEvent({ ...page, sequence }, scope),
      /sequence/,
    );
  }
});

test("Loom replaces the partial stream on completion even when the task awaits review or children", () => {
  for (const status of ["succeeded", "review", "waiting"]) {
    const { run, entries } = replay([
      row("run.started", {
        engine: "codex",
        agentName: "Editor",
        agentId: "a",
      }),
      row(
        "runtime.capabilities",
        { steer: true, permissions: false, resume: true, userInput: "false" },
        2,
      ),
      row("message.delta", { text: "Interim" }, 4),
      row("message.delta", { text: " result" }, 8),
      row("run.completed", { status, output: "Published result" }, 10),
    ]);
    assert.equal(run.status, "succeeded");
    assert.deepEqual(run.meta, {
      engine: "codex",
      label: "Editor",
      agentId: "a",
    });
    assert.deepEqual(run.capabilities.enabled, ["native-resume", "steer"]);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].status, "complete");
    assert.equal(entries[0].text, "Published result");
    assert.equal(entries[0].phase, "final_answer");
  }
});

test("Loom cancellation and failure keep the partial stream without leaking raw error text", () => {
  for (const status of ["cancelled", "failed"]) {
    const result = replay([
      row("message.delta", { text: "A" }),
      row("message.delta", { text: "B" }, 2),
      row("run." + status, { message: "private" }, 3),
    ]);
    assert.equal(result.run.status, status);
    assert.equal(result.entries[0].text, "AB");
    assert.equal(result.entries[0].status, "interrupted");
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
});

test("Loom distinguishes an initial message from a matching in-turn receipt", () => {
  const steer = { clientRequestId: "steer", nativeTurnId: "turn" };
  for (const [type, state] of [
    ["message.accepted", "accepted"],
    ["message.failed", "rejected"],
  ]) {
    const e = row(type, { id: "steer", error: "private" });
    assert.deepEqual(projectLoomEvent(e, scope), []);
    const { entries } = replay([row(type, { id: "first" }, 3), e], {
      ...scope,
      steer,
    });
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].value, { ...steer, state });
  }
});

test("Loom plans and child revisions replay without duplicating Codex pseudo-tools", () => {
  const plan = (status) => ({
    steps: [{ step: "Check", status }],
    explanation: "private",
  });
  const child = (status) => ({ id: "child", status, summary: "private" });
  const { entries } = replay(
    [
      row("plan.updated", plan("inProgress")),
      row("native.child", child("running"), 2),
      row(
        "tool.started",
        { toolCallId: "c", input: { type: "collabAgentToolCall" } },
        3,
      ),
      row(
        "tool.completed",
        { toolCallId: "c", result: { type: "collabAgentToolCall" } },
        4,
      ),
      row(
        "tool.started",
        { toolCallId: "m", input: { type: "userMessage" } },
        5,
      ),
      row("native.child", child("completed"), 7),
      row("native.child", child("shutdown"), 8),
      row("plan.updated", plan("completed"), 9),
      row("run.completed", { output: "Ready", status: "succeeded" }, 10),
    ],
    { ...scope, planTitle: "Plan" },
  );
  assert.deepEqual(
    entries.map((e) => e.kind),
    ["activity", "delegation", "message"],
  );
  assert.equal(entries[0].value.revision, 9);
  assert.equal(entries[0].value.status, "succeeded");
  assert.equal(entries[1].value.status, "succeeded");
  assert.equal(entries[1].value.revision, 7);
  assert.doesNotMatch(JSON.stringify(entries), /private/);
  assert.deepEqual(
    projectLoomEvent(row("plan.updated", plan("pending")), scope),
    [],
  );
});

test("Loom only includes explicitly public tool details and ignores unrecognized event payloads", () => {
  const { entries } = replay(
    [
      row("session.started", { nativeSessionId: "private" }),
      row(
        "tool.started",
        { toolCallId: "c", name: "Read", input: { path: "private" } },
        2,
      ),
      row(
        "tool.completed",
        { toolCallId: "c", status: "completed", result: "private" },
        3,
      ),
      row("file.changed", { changes: [{ path: "private" }] }, 4),
    ],
    { ...scope, publicOutput: "Allowed" },
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, "succeeded");
  assert.equal(entries[0].output, "Allowed");
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});
