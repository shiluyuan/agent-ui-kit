import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  createAgUiReceiver,
  followAgUi,
  resumeAgUiRun,
  AgUiConflict,
  projectAgUiRun,
} from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
const scope = { threadId: "t", runId: "r" };
const rows = [
  { event: { type: "RUN_STARTED", ...scope } },
  {
    event: { type: "STATE_SNAPSHOT", snapshot: { count: 1 } },
    stateVersion: 1,
  },
  { event: { type: "TEXT_MESSAGE_CHUNK", messageId: "m", delta: "中文" } },
  {
    event: {
      type: "STATE_DELTA",
      delta: [{ op: "replace", path: "/count", value: 2 }],
    },
    baseVersion: 1,
    stateVersion: 2,
  },
  {
    event: {
      type: "RUN_FINISHED",
      ...scope,
      outcome: {
        type: "interrupt",
        interrupts: [{ id: "q", reason: "confirm" }],
      },
    },
  },
].map((x, i) => ({ ...scope, sequence: i + 1, ...x }));
test("real SSE cut, overlap, state conflict, atomic recovery and next HTTP run", async (t) => {
  const paths = [],
    published = [];
  let resumed;
  const server = createServer(async (req, res) => {
    paths.push(req.url);
    if (req.url === "/next") {
      let data = "";
      for await (const c of req) data += c;
      resumed = JSON.parse(data);
      return res.end("ok");
    }
    if (req.url === "/checkpoint") return res.end(JSON.stringify(rows));
    res.setHeader("content-type", "text/event-stream");
    for (const row of req.url === "/0"
      ? rows.slice(0, 3)
      : [rows[2], { ...rows[3], baseVersion: 0 }])
      res.write(
        "id: " + row.sequence + "\ndata: " + JSON.stringify(row) + "\n\n",
      );
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const root = "http://127.0.0.1:" + server.address().port;
  const receiver = createAgUiReceiver(scope);
  const receipt = await followAgUi(receiver, {
    connect: (after, signal) => fetch(root + "/" + after, { signal }),
    checkpoint: async (signal) =>
      (await fetch(root + "/checkpoint", { signal })).json(),
    publish: (v, mode) => published.push([mode, v.through]),
    delayMs: 0,
  });
  assert.deepEqual(published, [
    ["append", 1],
    ["append", 2],
    ["append", 3],
    ["replace", 5],
  ]);
  assert.deepEqual(receipt.state, { count: 2 });
  assert.equal(receipt.drafts.at(-1).data.status, "paused");
  assert.equal(
    receipt.drafts.filter((e) => e.type === "message.delta").length,
    1,
  );
  const messages = [{ role: "assistant", id: "m", content: "中文" }];
  const next = resumeAgUiRun(
    {
      ...scope,
      state: receipt.state,
      messages,
      interrupts: receipt.interrupts,
    },
    "new",
    [{ interruptId: "q", status: "resolved", payload: true }],
  );
  await fetch(root + "/next", { method: "POST", body: JSON.stringify(next) });
  assert.deepEqual(paths, ["/0", "/3", "/checkpoint", "/next"]);
  assert.deepEqual(resumed, {
    protocolVersion: "1.0",
    threadId: "t",
    runId: "new",
    state: { count: 2 },
    messages,
    resume: next.resume,
  });
});
test("failed commit, fork, foreign scope and unauthorized resume fail closed", async () => {
  const receiver = createAgUiReceiver(scope);
  receiver.accept(rows[0]);
  await assert.rejects(
    receiver.deliver(rows[1], () => {
      throw Error("disk");
    }),
    /disk/,
  );
  assert.equal(receiver.cursor, 1);
  assert.throws(
    () => receiver.restore([{ ...rows[0], stateVersion: 3 }]),
    AgUiConflict,
  );
  assert.throws(
    () => receiver.accept({ ...rows[1], threadId: "other" }),
    /Foreign/,
  );
  assert.equal(receiver.cursor, 1);
  const state = {
      ...scope,
      messages: [],
      state: null,
      interrupts: [{ id: "i", responseSchema: { type: "string" } }],
    },
    reply = { interruptId: "i", status: "resolved", payload: "ok" };
  assert.throws(() => resumeAgUiRun(state, "new", [reply]), /schema/);
  assert.throws(
    () => resumeAgUiRun(state, "new", [{ ...reply, status: "cancelled" }]),
    /authorize/,
  );
  assert.throws(() => resumeAgUiRun(state, "new", []), /coverage/);
  assert.throws(
    () =>
      resumeAgUiRun(
        { ...state, interrupts: [{ id: "i", expiresAt: "bad" }] },
        "new",
        [reply],
      ),
    /Expired/,
  );
  assert.equal(
    resumeAgUiRun(state, "new", [reply], { validate: () => true }).resume[0]
      .payload,
    "ok",
  );
});
test("project a retraction and late failure without leaking original text", () => {
  const projected = projectAgUiRun(
    [
      rows[0].event,
      { type: "TEXT_MESSAGE_CHUNK", messageId: "m", delta: "withdrawn" },
      { type: "TEXT_MESSAGE_END", messageId: "m" },
      { type: "MESSAGES_SNAPSHOT", messages: [] },
      { type: "RUN_FINISHED", ...scope },
      { type: "RUN_ERROR", message: "late" },
    ],
    { requestRunId: "r" },
  );
  assert.equal(JSON.stringify(projected).includes("withdrawn"), false);
  assert.equal(projected.at(-1).data.status, "failed");
});
test("authorized live replacement removes withdrawn output and merges a reopened id", async () => {
  const r = createAgUiReceiver({ ...scope, initialState: { n: 1 } });
  const frames = [
    rows[0].event,
    ...["one", "two"].flatMap((delta) => [
      { type: "TEXT_MESSAGE_START", messageId: "m", role: "assistant" },
      { type: "TEXT_MESSAGE_CONTENT", messageId: "m", delta },
      { type: "TEXT_MESSAGE_END", messageId: "m" },
    ]),
  ];
  let current = [];
  const publish = (receipt, mode) => {
    current =
      mode === "replace" ? receipt.drafts : current.concat(receipt.drafts);
  };
  for (const event of frames)
    await r.deliver({ ...scope, event, sequence: r.cursor + 1 }, publish);
  assert.equal(current.at(-1).data.text, "onetwo");
  assert.equal(current.filter((d) => d.type === "message.completed").length, 1);
  await r.deliver(
    {
      ...scope,
      sequence: r.cursor + 1,
      event: { type: "MESSAGES_SNAPSHOT", messages: [] },
    },
    publish,
  );
  assert.deepEqual(
    current.map((d) => d.type),
    ["run.started"],
  );
});
