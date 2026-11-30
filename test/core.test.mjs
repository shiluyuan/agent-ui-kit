import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  applyEvents,
  createConversation,
  replayEvents,
  parseAgentEvent,
  checkAnswers,
  watchConversation,
  ResyncRequired,
} from "../dist/core/index.js";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import { createAgUiAdapter } from "../dist/adapters/ag-ui.js";
const read = (name) =>
  readFileSync(
    new URL("../docs/examples/" + name + ".jsonl", import.meta.url),
    "utf8",
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const frames = read("conversation");
for (const name of ["conversation", "background", "optional-families"]) {
  test("replay and redeliver " + name, () => {
    const rows = read(name),
      s = replayEvents(rows[0].sessionId, [...rows].reverse());
    assert.equal(s.sequence, rows.at(-1).sequence);
    assert.equal(applyEvents(s, structuredClone(rows)), s);
    const incremental = rows.reduce(
      (state, e) => applyEvents(state, [e]),
      createConversation(s.sessionId),
    );
    assert.deepEqual(incremental, s);
  });
}
test("durable retry, sequence fork and foreign session leave the accepted state intact", () => {
  const s = replayEvents("s-1", frames.slice(0, 2)),
    duplicate = structuredClone(frames[1]);
  duplicate.data.text = "changed";
  assert.throws(() => applyEvents(s, [duplicate]), /conflict/i);
  assert.throws(
    () => applyEvents(s, [{ ...frames[1], id: "other" }]),
    ResyncRequired,
  );
  assert.throws(
    () => applyEvents(s, [frames[2], { ...frames[3], sessionId: "other" }]),
    /session/i,
  );
  assert.equal(s.sequence, 2);
  assert.equal(s.entries.size, 1);
});
test("capability selection does not change event ownership when two tasks overlap", () => {
  const s = replayEvents("s-work", read("background"));
  const tasks = [...s.entries.values()].filter((e) => e.kind === "task");
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every((e) => e.value.originRunId === "r-intake"));
  assert.ok(s.runs.size >= 3);
});
test("closed run expires prompts and interrupts unfinished text", () => {
  const s = replayEvents("s-1", [
    ...frames.slice(0, 5),
    frames[9],
    { ...frames[11], data: { status: "cancelled" } },
  ]);
  const entries = [...s.entries.values()];
  assert.equal(entries.find((e) => e.kind === "approval").status, "expired");
  assert.equal(entries.find((e) => e.id === "m-answer").status, "interrupted");
  assert.equal(entries.find((e) => e.kind === "tool").status, "unknown");
});
test("wire value validation excludes raw reasoning and unoffered answer choices", () => {
  assert.throws(() =>
    parseAgentEvent({
      ...frames[1],
      type: "reasoning.delta",
      data: { messageId: "s", text: "hidden", visibility: "private" },
    }),
  );
  assert.throws(() =>
    checkAnswers(
      {
        questions: [
          {
            id: "q",
            kind: "single",
            required: true,
            options: [{ id: "a", label: "A" }],
          },
        ],
      },
      { q: "b" },
    ),
  );
});
test("kernel projection honors native completion, cleanup and host-owned business state", () => {
  const base = {
    eventVersion: 1,
    scope: "run",
    executionId: "x",
    epoch: "e",
    runId: "r",
    sessionId: "s",
    runtimeSequence: "1",
  };
  for (const type of [
    "runtime.session_bound",
    "run.native_ended",
    "delegation.observed",
  ])
    assert.deepEqual(projectKernelEvent({ ...base, type, data: {} }), []);
  assert.deepEqual(
    projectKernelEvent({
      ...base,
      type: "run.closed",
      data: { outcome: "interrupted", cleanup: "unconfirmed" },
    })[0].data,
    { status: "interrupted" },
  );
});
test("AG-UI text and tool input keep independent identities", () => {
  const adapt = createAgUiAdapter();
  assert.equal(
    adapt({ type: "RUN_STARTED", runId: "r" })[0].type,
    "run.started",
  );
  adapt({ type: "TEXT_MESSAGE_START", messageId: "m", role: "assistant" });
  adapt({ type: "TEXT_MESSAGE_CONTENT", messageId: "m", delta: "hello" });
  assert.equal(
    adapt({ type: "TEXT_MESSAGE_END", messageId: "m" })[0].data.text,
    "hello",
  );
  adapt({ type: "TOOL_CALL_START", toolCallId: "z", toolCallName: "lookup" });
  adapt({ type: "TOOL_CALL_ARGS", toolCallId: "z", delta: '{"q":1}' });
  assert.deepEqual(
    adapt({ type: "TOOL_CALL_END", toolCallId: "z" })[0].data.input,
    { q: 1 },
  );
  assert.equal(
    adapt({ type: "RUN_FINISHED", runId: "r" })[0].data.status,
    "succeeded",
  );
});
test("recover from an expired cursor, ignore delivery from the old subscription and preserve the last valid cursor", async () => {
  const history = [],
    subs = [];
  let page = 0,
    snapshots = 0;
  const source = {
    async readPage(cursor) {
      history.push(cursor);
      if (++page === 2) throw new ResyncRequired("expired");
      return {
        events: page === 1 ? frames.slice(0, 2) : [],
        nextCursor: page === 1 ? "a" : "b",
      };
    },
    async readSnapshot() {
      snapshots++;
      return { events: frames.slice(0, 4), cursor: "snapshot" };
    },
    subscribe(cursor, batch, disconnect) {
      subs.push({ batch, disconnect, cursor });
      return () => {};
    },
  };
  const states = [];
  const stop = watchConversation("s-1", source, (v) => states.push(v), 2);
  try {
    await until(() => subs.length === 1);
    subs[0].disconnect(Error("lost"));
    await until(() => subs.length === 2);
    subs[0].batch({ events: frames.slice(7), nextCursor: "stale" });
    subs[1].batch({ events: frames.slice(4, 6), nextCursor: "c" });
    assert.equal(states.at(-1).state.sequence, 6);
    assert.deepEqual(history, [null, "a", "snapshot"]);
    assert.equal(snapshots, 1);
  } finally {
    stop();
  }
});
async function until(fn) {
  for (let i = 0; i < 200 && !fn(); i++)
    await new Promise((r) => setTimeout(r, 3));
  assert.ok(fn());
}
test("compact AG-UI chunks expand across omitted IDs and flush before closing", () => {
  const a = createAgUiAdapter();
  a({ type: "RUN_STARTED", runId: "r" });
  a({ type: "TEXT_MESSAGE_CHUNK", messageId: "m" });
  a({ type: "TEXT_MESSAGE_CHUNK", delta: "one" });
  const next = a({ type: "TEXT_MESSAGE_CHUNK", messageId: "m2", delta: "two" });
  assert.deepEqual(
    next.map((x) => x.data.text),
    ["one", "two"],
  );
  a({
    type: "TOOL_CALL_CHUNK",
    toolCallId: "t",
    toolCallName: "test",
    delta: '{"a":',
  });
  a({ type: "TOOL_CALL_CHUNK", delta: "42}" });
  const finish = a({ type: "RUN_FINISHED", runId: "r" });
  assert.deepEqual(
    finish.map((e) => e.type),
    ["message.completed", "tool.input.ready", "run.status"],
  );
  assert.deepEqual(finish[1].data.input, { a: 42 });
});
