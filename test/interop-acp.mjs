// Run with the matching Kernel checkout and release worker (KERNEL_REPO, KERNEL_BIN).
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  applyEvents, createCheckpoint, createConversation, replayEvents, restoreCheckpoint,
} from "@shiluyuan/agent-ui-kit/core";
import { openJournal } from "../examples/sqlite-host.mjs";

const kernel = resolve(process.env.KERNEL_REPO ?? join(import.meta.dirname, "../../agent-kernel"));
const { setup, until } = await import(pathToFileURL(join(kernel, "test/support/worker.mjs")));

const input = { path: "note.md" };
const content = [{ type: "content", content: { type: "text", text: "structured result" } }];
const title = "Read note.md";
const completed = { status: "completed", rawOutput: "result" };
const cases = [
  ["title-at-end", [{ ...completed, title }]],
  ["title-only", [{ title }, completed]],
  ["repeated-input", [{ rawInput: input, status: "in_progress" }, completed]],
  ["late-input", [{ rawInput: { path: "late-private" } }, completed]],
  ["revised-input", [{ rawInput: { path: "revised-private" } }, completed]],
  ["early-output", [{ rawOutput: "early" }, { status: "completed" }], "early"],
  ["null-output", [{ rawOutput: "early" }, { status: "completed", rawOutput: null }], "early"],
  ["early-content", [{ content }, { status: "completed" }], content],
  ["duplicate", [completed, completed]],
  ["conflict", [
    { ...completed, name: "different_tool", rawOutput: "conflicting-private" },
    completed, { status: "failed" },
  ]],
];

function frames() {
  // Start all tools before sending sparse updates to detect state leaking across calls.
  return [
    ...cases.map(([toolCallId]) => ({
      sessionUpdate: "tool_call", toolCallId, name: "read_file", title: "Reading",
      status: "in_progress", ...(toolCallId === "late-input" ? {} : { rawInput: input }),
    })),
    ...cases.flatMap(([toolCallId, changes]) => changes.map((change) => ({
      sessionUpdate: "tool_call_update", toolCallId, ...change,
    }))),
    { sessionUpdate: "config_option_update", configOptions: [] },
    { sessionUpdate: "plan", entries: [{ content: "Review", priority: "high", status: "pending" }] },
    { sessionUpdate: "usage_update", size: 128000, used: 9000, cost: { amount: 0.02, currency: "USD" } },
  ];
}

function readAll(journal, sessionId, after = "0") {
  const events = [];
  let page;
  do {
    page = journal.readPage(sessionId, after, 3);
    events.push(...page.events);
    after = page.nextCursor;
  } while (page.hasMore);
  return events;
}

test("ACP v1 sparse updates agree live, after reconnect, on full replay and after SQLite reopen", async (t) => {
  const sessionId = "acp", runId = "turn";
  let journal, prefix, replayed = 0, replaying = false;
  let live = createConversation(sessionId);
  const { dir, events, run, worker } = await setup(t, {
    peerArgs: ["frames"],
    onEvent(fact) {
      const committed = journal.commitFact(fact);
      if (replaying) {
        assert.deepEqual(committed, []);
        replayed++;
        return;
      }
      live = applyEvents(live, committed);
      if (fact.type === "tool.started" && fact.data.callId === "conflict")
        prefix = journal.snapshot(sessionId);
    },
  });
  const path = join(dir, "host.sqlite");
  let db = new DatabaseSync(path);
  try {
    journal = openJournal(db);
    live = applyEvents(live, [journal.publish(sessionId, { type: "run.started", runId, data: {} })]);
    await run(JSON.stringify({ frames: frames() }), { sessionId, runId });
    const final = await worker.completion;
    assert.equal(final.data.outcome, "succeeded");
    assert.equal(final.data.cleanup, "confirmed");
    assert.ok(prefix);
    const original = structuredClone(events);
    const ofType = (type) => original.filter((e) => e.type === type).map((e) => e.data);
    assert.equal(ofType("tool.completed").length, cases.length);
    assert.equal(ofType("tool.started").length, cases.length);
    assert.equal(ofType("tool.input.ready").length, cases.length - 1);
    assert.deepEqual(ofType("diagnostic").map((d) => d.code), [
      "acp_late_tool_input", "acp_late_tool_input", "acp_tool_identity_conflict",
      "acp_tool_terminal_conflict", "acp_session_cost",
    ]);
    assert.doesNotMatch(JSON.stringify(original), /-private/);

    const entries = [...live.entries.values()];
    const tools = entries.filter((entry) => entry.kind === "tool");
    assert.equal(tools.length, cases.length);
    for (const [id, , output = "result"] of cases) {
      const tool = tools.find((entry) => entry.id === id);
      assert.ok(tool, id);
      assert.equal(tool.name, "read_file", id);
      assert.equal(tool.status, "succeeded", id);
      assert.deepEqual(tool.output, output, id);
      assert.deepEqual(tool.input, id === "late-input" ? undefined : input, id);
      if (id.startsWith("title")) assert.equal(tool.progress.message, title);
    }
    const plan = entries.find((entry) => entry.kind === "activity").value;
    assert.equal(plan.status, "ended");
    assert.equal(plan.steps[0].status, "pending");
    assert.equal(live.runs.get(runId).status, "succeeded");
    assert.deepEqual(live.runs.get(runId).options, { modes: [], models: [] });
    assert.deepEqual(entries.find((entry) => entry.kind === "usage").value.counts,
      { contextUsed: "9000", contextLimit: "128000" });

    const expected = createCheckpoint(live);
    const resume = restoreCheckpoint(sessionId, prefix.checkpoint);
    assert.deepEqual(createCheckpoint(applyEvents(resume, readAll(journal, sessionId, prefix.cursor))), expected);
    assert.deepEqual(journal.snapshot(sessionId).checkpoint, expected);
    assert.deepEqual(journal.snapshot(sessionId).checkpoint, expected);

    db.close();
    db = new DatabaseSync(path);
    journal = openJournal(db);
    replaying = true;
    await worker.replay("0");
    await until(() => replayed === original.length);
    assert.deepEqual(events.slice(original.length), original);
    const all = readAll(journal, sessionId);
    assert.equal(all.length, live.sequence);
    assert.equal(all.filter((e) => e.type === "tool.completed").length, cases.length);
    assert.deepEqual(createCheckpoint(replayEvents(sessionId, all)), expected);
    const restored = restoreCheckpoint(sessionId, journal.snapshot(sessionId).checkpoint);
    assert.deepEqual(createCheckpoint(restored), expected);
    const conflicting = { ...original[0], data: { changed: true } };
    assert.throws(() => journal.commitFact(conflicting), /Conflicting runtime fact/);
  } finally {
    db.close();
  }
});

test("12 concurrent ACP sessions isolate approval, denial and cancellation during replay", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const journal = openJournal(db);
  const lanes = await Promise.all(Array.from({ length: 12 }, async (_, index) => {
    const sessionId = "lane-" + index;
    const { run, worker, events } = await setup(t, {
      timeoutSeconds: 30,
      onEvent(fact) {
        assert.equal(fact.sessionId, sessionId);
        journal.commitFact(fact);
      },
    });
    await run("permissions", { executionId: sessionId, sessionId });
    await until(() => events.filter((e) => e.type === "approval.requested").length === 2);
    return { worker, events, sessionId, index };
  }));
  // Do not settle any request until all workers are simultaneously waiting.
  await Promise.all(lanes.map(async ({ worker, events, sessionId, index }) => {
    const option = [null, "yes", "no"][index % 3];
    const pending = events.filter((e) => e.type === "approval.requested").reverse();
    const prefix = journal.snapshot(sessionId);
    if (option === null) {
      await worker.cancel();
      await worker.completion;
      await assert.rejects(worker.resolveApproval(pending[0].data.requestId, "yes"));
    } else {
      for (const { data } of pending)
        await worker.resolveApproval(data.requestId, option, "decision-" + data.callId);
    }
    const result = await worker.completion;
    assert.equal(result.data.cleanup, "confirmed");
    assert.equal(result.data.outcome, option ? "succeeded" : "cancelled");
    const count = events.length;
    const checkpoint = journal.snapshot(sessionId).checkpoint;
    await worker.replay("0");
    await until(() => events.length === count * 2);
    assert.deepEqual(events.slice(count), events.slice(0, count));
    const tail = readAll(journal, sessionId, prefix.cursor);
    const resumed = applyEvents(restoreCheckpoint(sessionId, prefix.checkpoint), tail);
    assert.deepEqual(createCheckpoint(resumed), checkpoint);
    assert.deepEqual(createCheckpoint(replayEvents(sessionId, readAll(journal, sessionId))), checkpoint);
    const cards = [...resumed.entries.values()].filter((e) => e.kind === "approval");
    assert.equal(cards.length, 2);
    for (const card of cards) {
      assert.equal(card.status, option ? "resolved" : "expired");
      assert.equal(card.optionId, option ?? undefined);
    }
  }));
});
