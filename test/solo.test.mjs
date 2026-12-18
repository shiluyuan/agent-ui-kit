import test from "node:test";
import assert from "node:assert/strict";
import {
  replayEvents,
  createCheckpoint,
  restoreCheckpoint,
  applyEvents,
  discoverAgent,
  createFrontendTools,
  createSharedAgentState,
  AgentStateConflict,
  composeAgentMiddleware,
} from "@shiluyuan/agent-ui-kit/core";
import {
  projectAgUiRun,
  createAgUiReceiver,
} from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import {
  basicCatalog,
  createFormSurface,
  encodeFormAnswers,
} from "@shiluyuan/agent-ui-kit/adapters/a2ui";
const ids = { threadId: "t", runId: "r" },
  start = { type: "RUN_STARTED", ...ids },
  end = { type: "RUN_FINISHED", ...ids };
const tool = (toolCallId) => [
  { type: "TOOL_CALL_START", toolCallName: "pick", toolCallId },
  { type: "TOOL_CALL_ARGS", toolCallId, delta: "{}" },
  { type: "TOOL_CALL_END", toolCallId },
];
const event = (v, i) => ({
  ...v,
  sequence: i + 1,
  id: "e" + i,
  version: 1,
  sessionId: "s",
  createdAt: "2026-01-01T00:00:00.000Z",
});
const project = (frames) =>
  projectAgUiRun(frames, { requestRunId: "r" }).map(event);
test("AG-UI success retains derived frontend calls across snapshot, terminal receipt and reload", () => {
  const frames = [
    start,
    ...tool("one"),
    ...tool("two"),
    {
      type: "TOOL_CALL_RESULT",
      toolCallId: "two",
      messageId: "m",
      content: [{ type: "text", text: "media" }],
    },
    end,
  ];
  const receiver = createAgUiReceiver(ids);
  frames.forEach((e, i) =>
    receiver.accept({ ...ids, sequence: i + 1, event: e }),
  );
  assert.deepEqual(receiver.snapshot().pendingToolCallIds, ["one"]);
  const list = project(frames),
    state = restoreCheckpoint("s", createCheckpoint(replayEvents("s", list)));
  assert.deepEqual(state.runs.get("r").pendingToolCallIds, ["one"]);
  assert.equal([...state.entries.values()][0].status, "ready");
  assert.equal([...state.entries.values()][1].output[0].text, "media");
  const result = event(
    {
      runId: "r",
      type: "tool.completed",
      data: { callId: "one", status: "succeeded", output: "done" },
    },
    list.length,
  );
  assert.throws(
    () =>
      applyEvents(state, [
        event(
          {
            ...list.at(-1),
            data: { status: "succeeded", pendingToolCallIds: ["bogus"] },
          },
          list.length,
        ),
      ]),
    /pending/i,
  );
  assert.throws(
    () =>
      replayEvents("s", [
        list[0],
        event(
          {
            ...list.at(-1),
            data: { status: "succeeded", pendingToolCallIds: ["bogus"] },
          },
          1,
        ),
      ]),
    /pending/i,
  );
  const done = applyEvents(state, [result]);
  assert.equal(done.runs.get("r").pendingToolCallIds, undefined);
  assert.equal(
    [...restoreCheckpoint("s", createCheckpoint(done)).entries.values()][0]
      .status,
    "succeeded",
  );
  assert.throws(
    () => applyEvents(done, [event(result, list.length + 1)]),
    /closure/,
  );
  assert.throws(
    () =>
      project([
        start,
        ...tool("a"),
        ...tool("b"),
        {
          ...end,
          outcome: { type: "success", pendingToolCallIds: ["b", "a"] },
        },
      ]),
    /Conflicting/,
  );
  assert.equal(
    project([start, ...tool("a"), { type: "RUN_ERROR", message: "stop" }]).at(
      -1,
    ).data.pendingToolCallIds,
    undefined,
  );
});
test("usage is inclusive, scoped and final even on error; encrypted content stays private", () => {
  const usage = [
    {
      model: "m",
      provider: "p",
      inputTokens: 100,
      cachedInputTokens: 40,
      cacheWriteInputTokens: 0,
      outputTokens: 10,
      reasoningTokens: 5,
      totalTokens: 110,
    },
    { model: "n", provider: "q", totalTokens: 7 },
  ];
  const result = project([
    start,
    {
      type: "REASONING_ENCRYPTED_VALUE",
      subtype: "message",
      entityId: "m",
      encryptedValue: "private",
    },
    { type: "RUN_ERROR", message: "error", usage },
  ]);
  assert.equal(JSON.stringify(result).includes("private"), false);
  assert.deepEqual(result[1].data.counts, {
    input: "100",
    output: "10",
    cacheRead: "40",
    cacheWrite: "0",
    reasoning: "5",
    total: "110",
  });
  assert.equal(result[2].data.model, "n");
  assert.equal(result[2].data.counts.input, undefined);
  assert.equal(replayEvents("s", result).entries.size, 2);
  assert.throws(
    () => project([start, { ...end, usage: [{ inputTokens: -1 }] }]),
    /token/,
  );
});
test("capability omission is unknown and cannot override a policy", () => {
  const info = discoverAgent(
    {
      tools: { clientProvided: true },
      reasoning: { supported: false },
      multimodal: { input: { pdf: true } },
    },
    { hide: ["pdf"], fallback: ["images", "reasoning"] },
  );
  assert.equal(info.status("images"), "unknown");
  assert.equal(info.visible("images"), true);
  assert.equal(info.visible("pdf"), false);
  assert.equal(info.visible("reasoning"), false);
  assert.equal(info.visible("frontendTools"), true);
});
test("optimistic state rollback, conflict draft and scoped subscription", async () => {
  let head = { version: 1, value: { id: 2 } },
    fail = false;
  const client = createSharedAgentState({
    load: async () => head,
    save: async (version, value) => {
      if (fail) throw Error("offline");
      if (version !== head.version) throw new AgentStateConflict();
      return (head = { version: version + 1, value });
    },
  });
  const observed = [];
  client.subscribe(
    (s) => s.head?.version,
    (x) => observed.push(x),
  );
  await client.refresh();
  await client.update({ id: 3 });
  head = { version: 3, value: { id: 5 } };
  await assert.rejects(client.update({ id: 4 }), AgentStateConflict);
  assert.equal(client.snapshot().draft.value.id, 4);
  assert.equal(client.snapshot().head.value.id, 5);
  fail = true;
  const failed = client.update({ id: 7 });
  assert.equal(client.snapshot().value.id, 7);
  await assert.rejects(failed, /offline/);
  assert.equal(client.snapshot().value.id, 5);
  assert.equal(client.snapshot().optimistic, false);
  assert.deepEqual(observed, [undefined, 1, 2, 3]);
  client.dispose();
  await assert.rejects(client.refresh());
});
test("frontend claim deduplication, middleware, timeout, cancel and authorization", async () => {
  let runs = 0;
  const log = [],
    input = { id: "i", name: "pick", input: { ok: true }, claim: "claim" };
  const tools = createFrontendTools({
    authorize: (req) => req.input.ok,
    middleware: [
      async (_, next) => {
        log.push("begin");
        const r = await next();
        log.push("end");
        return r;
      },
    ],
  });
  tools.register("pick", {
    validate: () => true,
    run: async () => {
      runs++;
      return "ok";
    },
  });
  const [a, b] = await Promise.all([
    tools.execute(input),
    tools.execute(input),
  ]);
  assert.deepEqual(a, b);
  assert.equal(runs, 1);
  assert.deepEqual(log, ["begin", "end"]);
  assert.throws(() => tools.execute({ ...input, name: "other" }), /conflict/);
  assert.equal(
    (await tools.execute({ ...input, claim: "c2", input: { ok: false } }))
      .status,
    "denied",
  );
  tools.register("slow", {
    validate: () => true,
    timeoutMs: 30,
    run: () => new Promise(() => {}),
  });
  assert.equal(
    (await tools.execute({ ...input, claim: "c3", name: "slow" })).status,
    "timeout",
  );
  const pending = tools.execute({ ...input, claim: "c4", name: "slow" });
  await Promise.resolve();
  tools.cancel("c4");
  assert.equal((await pending).status, "cancelled");
  const early = tools.execute({ ...input, claim: "c5" });
  tools.cancel("c5");
  assert.equal((await early).status, "cancelled");
  assert.equal(runs, 1);
  tools.dispose();
  const chain = composeAgentMiddleware(
    [
      async (_, next) => {
        await next();
        return next();
      },
    ],
    async () => 1,
  );
  await assert.rejects(chain({}), /Repeated/);
});
test("A2UI sends stable choice IDs and refuses stale forms", () => {
  const receive = createFormSurface("report");
  const send = (op, args) =>
    receive({ version: "1.0", [op]: { surfaceId: "report", ...args } });
  send("createSurface", { catalogId: basicCatalog });
  const view = send("updateComponents", {
    components: [
      { id: "root", component: "Column", children: ["range"] },
      {
        id: "range",
        component: "ChoicePicker",
        label: "范围",
        value: { "@path": "/range" },
        options: [
          { label: "当月", value: "month" },
          { label: "当年", value: "year" },
        ],
      },
    ],
  });
  assert.deepEqual(encodeFormAnswers(view, ["当月"]), { range: ["month"] });
  const next = send("updateDataModel", { path: "/range", value: ["year"] });
  view.revision = next.revision;
  assert.throws(() => encodeFormAnswers(view, ["当月"]));
  assert.deepEqual(encodeFormAnswers(next, ["当年"]), { range: ["year"] });
  send("deleteSurface", {});
  assert.throws(() => encodeFormAnswers(next, ["当年"]));
});
