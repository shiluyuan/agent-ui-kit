// Optional MRI host check. Synthetic provider notifications only.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createMriTurnAdapter } from "@shiluyuan/agent-ui-kit/adapters/mri";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";

const context = { projectId: "p", sessionId: "s", turnId: "turn", runId: "r" };
const frames = [
  ["item/reasoning/textDelta", { itemId: "summary", delta: "private" }],
  [
    "item/reasoning/summaryTextDelta",
    { itemId: "summary", summaryIndex: 0, delta: "Checking" },
  ],
  [
    "item/completed",
    { item: { id: "summary", type: "reasoning", summary: ["Checked"] } },
  ],
  [
    "turn/plan/updated",
    { plan: [{ step: "Read filenames", status: "completed" }] },
  ],
  [
    "item/started",
    { item: { id: "answer", type: "agentMessage", phase: "final_answer" } },
  ],
  ["item/agentMessage/delta", { itemId: "answer", delta: "Indexed" }],
  [
    "item/completed",
    {
      item: {
        id: "answer",
        type: "agentMessage",
        phase: "final_answer",
        text: "Indexed three files",
      },
    },
  ],
  ["turn/completed", { turn: { id: "turn", status: "completed" } }],
];
const load = (dir, path) => import(pathToFileURL(resolve(dir, path)));
const time = "2026-11-30T01:02:03Z";
function replay(drafts) {
  assert.doesNotMatch(JSON.stringify(drafts), /private/);
  const state = replayEvents(
    "s",
    drafts.map((d, i) => ({
      ...d,
      version: 1,
      id: "e" + i,
      sequence: i + 1,
      sessionId: "s",
      createdAt: time,
    })),
  );
  assert.equal(state.runs.get("r").status, "succeeded");
  return [...state.entries.values()];
}
const content = (entries) =>
  entries
    .filter(
      (e) =>
        e.kind === "reasoning" ||
        (e.kind === "message" && e.role === "assistant"),
    )
    .map((e) => [e.kind, e.status, e.text]);

function comparable(entries) {
  const plan = entries.find(
    (e) => e.kind === "activity" && e.value.kind === "plan",
  ).value;
  return {
    content: content(entries),
    status: plan.status,
    steps: plan.steps.map((s) => [s.label, s.status]),
  };
}

async function verifyMri(root) {
  const { codexEvents } = await load(root, "server/agent/events/codex.ts");
  const { claudeEvents } = await load(root, "server/agent/events/claude.ts");
  const { appendConversation, restoreConversation } = await load(
    root,
    "shared/chat/conversation/reducer.ts",
  );
  const { appendChatEvent } = await load(
    root,
    "shared/chat/conversation/events.ts",
  );
  const { presentTurn } = await load(
    root,
    "shared/chat/conversation/presentation.ts",
  );
  const { aguiEvents } = await load(root, "shared/chat/agui.ts");
  const rows = [];
  const append = (kind, data = {}) =>
    rows.push({
      id: rows.length + 1,
      project: "p",
      time,
      kind,
      data: { turn: "turn", ...data },
    });
  const request = {
    signal: new AbortController().signal,
    event: async (e) => append(e.kind, e.data),
  };
  append("turn.user", {
    text: "Index files",
    agent: "codex",
    model: "fixture",
  });
  append("turn.started");
  const stream = codexEvents(request);
  try {
    for (const [method, params] of frames) stream.handle(method, params);
    await stream.drain();
  } finally {
    stream.close();
  }
  append("turn.done", { text: "Indexed three files", durationMs: 5 });
  append("turn.idle");
  const cut = rows.findIndex((e) => e.kind === "assistant.message");
  assert.ok(cut > 2);
  const history = rows.slice(0, cut),
    resumed = rows.slice(cut - 2);
  const state = appendConversation(restoreConversation(history), resumed);
  assert.equal(appendConversation(state, resumed), state);
  const native = presentTurn(state.turns[0]);
  const projected = replay(
    [...history, ...resumed].flatMap(createMriTurnAdapter(context)),
  );
  const compacted = replay(
    rows.reduce(appendChatEvent, []).flatMap(createMriTurnAdapter(context)),
  );
  assert.deepEqual(projected, compacted);
  assert.deepEqual(content(projected), [
    ["reasoning", "complete", "Checked"],
    ["message", "complete", native.answer.text],
  ]);
  assert.equal(native.answer.text, "Indexed three files");
  assert.equal(
    projected.find((e) => e.kind === "activity").value.status,
    "succeeded",
  );
  const pipeline = rows.filter((e) => e.kind.startsWith("turn."));
  const reply = replay(pipeline.flatMap(createMriTurnAdapter(context)));
  assert.equal(reply.length, 2);
  assert.equal(reply[0].role, "user");
  assert.equal(
    reply[1].text,
    aguiEvents("s", pipeline).find((e) => e.type === "TEXT_MESSAGE_CONTENT")
      .delta,
  );

  rows.length = 0;
  append("turn.user", {
    text: "Index files",
    agent: "claude",
    model: "fixture",
  });
  append("turn.started");
  const claude = claudeEvents(request);
  try {
    const send = (event) => claude.handle({ type: "stream_event", event });
    send({ type: "message_start", message: { id: "m" } });
    send({
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking" },
    });
    send({
      type: "content_block_delta",
      index: 0,
      delta: { type: "thinking_delta", thinking: "private" },
    });
    send({ type: "content_block_stop", index: 0 });
    send({
      type: "content_block_start",
      index: 1,
      content_block: { type: "text" },
    });
    send({
      type: "content_block_delta",
      index: 1,
      delta: { type: "text_delta", text: "Indexed" },
    });
    send({ type: "message_stop" });
    await claude.drain();
  } finally {
    claude.close();
  }
  append("turn.done", { text: "Indexed" });
  assert.ok(rows.some((e) => e.data.source === "provider-visible"));
  assert.deepEqual(
    content(replay(rows.flatMap(createMriTurnAdapter(context)))),
    [["message", "complete", "Indexed"]],
  );
  return comparable(projected);
}

// Optional second path. Give the same fixture to a real worker over Codex stdio.
async function peer() {
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
  for await (const line of createInterface({ input: process.stdin })) {
    const { method, id } = JSON.parse(line);
    if (id === undefined) continue;
    if (method === "turn/start") {
      send({ id, result: { turn: { id: "turn" } } });
      for (const [method, payload] of frames)
        send({
          method,
          params: { threadId: "thread", turnId: "turn", ...payload },
        });
    } else if (method === "thread/start")
      send({ id, result: { thread: { id: "thread" } } });
    else send({ id, result: { userAgent: "fixture" } });
  }
}
async function verifyKernel(root, expected) {
  const { createKernelClient } = await load(root, "bindings/node/index.mjs");
  const dir = await mkdtemp(join(tmpdir(), "mri-worker-"));
  try {
    const config = join(dir, "test.json");
    await writeFile(
      config,
      JSON.stringify({
        workspaces: { test: dir },
        policies: {
          p: {
            backends: ["codex"],
            workspaces: ["test"],
            capabilities: ["stream"],
          },
        },
        backends: {
          codex: {
            command: process.execPath,
            args: [fileURLToPath(import.meta.url), "--peer"],
          },
        },
        timeoutSeconds: 10,
      }),
    );
    const drafts = [];
    const worker = await createKernelClient({
      binary: resolve(
        process.env.KERNEL_BIN || join(root, "target/release/agent-kernel"),
      ),
      config,
      env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir },
      commitEvent: async (e) => {
        drafts.push(...projectKernelEvent(e));
      },
    });
    try {
      await worker.start({
        executionId: "test",
        epoch: "1",
        backend: "codex",
        policyRef: "p",
        workspaceRef: "test",
        sessionId: "s",
        runId: "r",
        input: "Index files",
        requiredCapabilities: [],
      });
      assert.equal((await worker.completion).data.outcome, "succeeded");
      assert.deepEqual(comparable(replay(drafts)), expected);
    } finally {
      await worker.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
if (process.argv[2] === "--peer") await peer();
else {
  if (!process.env.MRI_REPO)
    throw Error("Set MRI_REPO to the mri-data-agent checkout");
  const expected = await verifyMri(process.env.MRI_REPO);
  console.log(
    "MRI native processors, public summary, plan, replay and pipeline answer passed",
  );
  if (process.env.KERNEL_REPO) {
    await verifyKernel(process.env.KERNEL_REPO, expected);
    console.log(
      "MRI and Kernel agree on the public summary, plan and final answer",
    );
  }
}
