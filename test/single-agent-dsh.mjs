// Real worker and DSH SDK, synthetic Responses events. Never forward a request.
import { exerciseDisconnect } from "./support/durable-http.mjs";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createRuntime } from "../examples/starter/runtime.mjs";

const root = await mkdtemp(join(tmpdir(), "solo-dsh-"));
const dir = resolve(process.env.KERNEL_DIR);
const env = {
  KERNEL_DIR: dir,
  AGENT_SINGLE_DIR: join(root, "store"),
  KERNEL_CONFIG: join(root, "config.json"),
  KERNEL_BACKEND: "dsh",
  KERNEL_MODEL: "synthetic",
  HOME: root,
  DSH_HOME: join(root, "dsh"),
  NARB_DISABLE_NATIVE_CACHE: "1",
  PATH: process.env.PATH,
  NO_PROXY: "127.0.0.1,localhost",
  DSH_OPENAI_BASE_URL: "https://opencode.ai/inference/go/openai/v1",
  DSH_OPENAI_API_KEY: "test-fixture-only",
};
await mkdir(join(root, "workspace"));
await writeFile(
  env.KERNEL_CONFIG,
  JSON.stringify({
    workspaces: { project: join(root, "workspace") },
    backends: {
      dsh: {
        command: process.execPath,
        args: [join(dir, "bridges/sdk-node/bridge.mjs")],
        inheritEnv: [
          "HOME",
          "PATH",
          "DSH_HOME",
          "DSH_OPENAI_BASE_URL",
          "DSH_OPENAI_API_KEY",
          "NO_PROXY",
          "NARB_DISABLE_NATIVE_CACHE",
        ],
      },
    },
    policies: {
      default: {
        workspaces: ["project"],
        backends: ["dsh"],
        capabilities: ["stream"],
      },
    },
  }),
);
const calls = [];
const previous = globalThis.fetch;
let app;
globalThis.fetch = async (url, request) => {
  assert.equal(url, env.DSH_OPENAI_BASE_URL + "/responses");
  assert.equal(request.headers.authorization, "Bearer test-fixture-only");
  const { input, model } = JSON.parse(request.body);
  calls.push({
    input: JSON.stringify(input),
    key: request.headers["x-opencode-session"],
  });
  if (calls.length === 4) return synthetic(model, "bad\0answer");
  if (calls.length === 5)
    return new Response("private error", {
      status: 429,
      headers: { "retry-after": "14107" },
    });
  return synthetic(model, "reply-token-" + calls.length);
};
function synthetic(model, text) {
  const item = { type: "message", role: "assistant", id: "msg_1" };
  const part = { type: "output_text", text: "", annotations: [] };
  const output = { ...item, status: "completed", content: [{ ...part, text }] };
  const response = {
    id: "resp_1",
    object: "response",
    model,
    status: "in_progress",
    output: [],
  };
  const index = { item_id: item.id, output_index: 0, content_index: 0 };
  const frames = [
    { type: "response.created", response },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", content: [] },
    },
    { type: "response.content_part.added", ...index, part },
    { type: "response.output_text.delta", ...index, delta: text },
    { type: "response.output_text.done", ...index, text },
    { type: "response.content_part.done", ...index, part: { ...part, text } },
    { type: "response.output_item.done", output_index: 0, item: output },
    {
      type: "response.completed",
      response: {
        ...response,
        status: "completed",
        output: [output],
        usage: {
          input_tokens: 8,
          output_tokens: 3,
          total_tokens: 11,
          input_tokens_details: { cached_tokens: 2 },
        },
      },
    },
  ];

  return new Response(
    frames
      .map(
        (frame, sequence_number) =>
          "event: " +
          frame.type +
          "\ndata: " +
          JSON.stringify({ ...frame, sequence_number }) +
          "\n\n",
      )
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}
const change = (action) => app.change(app.snapshot().single, action);
async function send(input) {
  const id = app.admit({
    ...app.snapshot().single,
    request: randomUUID(),
    input,
  });
  return app.run(input, () => {}, AbortSignal.timeout(20000), id);
}
try {
  app = await createRuntime(env);
  change({ type: "remember", id: "format", content: "AABB-1771" });
  assert.equal(await send("CHAT-112"), "succeeded");
  await app.close();
  app = await createRuntime(env);
  assert.equal(await send("CHAT-222"), "succeeded");
  assert.equal(calls[0].key, calls[1].key);
  assert.match(calls[1].input, /AABB-1771/);
  assert.match(calls[1].input, /CHAT-112/);
  assert.match(calls[1].input, /reply-token-1/);
  change({ type: "new" });
  change({ type: "remember", id: "format", content: "CCDD-4412" });
  assert.equal(await send("CHAT-333"), "succeeded");
  assert.notEqual(calls[2].key, calls[0].key);
  assert.doesNotMatch(calls[2].input, /AABB-1771|CHAT-112|reply-token-1/);
  assert.match(calls[2].input, /CCDD-4412/);
  change({ type: "forget", id: "format" });
  assert.notEqual(await send("CHAT-444"), "succeeded");
  assert.equal(app.snapshot().single.activeRequest, null);
  assert.equal(app.snapshot().single.turns.at(-1).answer, null);
  await send("CHAT-555");
  assert.doesNotMatch(calls[4].input, /CHAT-444|bad/);
  assert.doesNotMatch(calls[3].input, /CCDD-4412/);
  assert.doesNotMatch(
    JSON.stringify(app.snapshot()),
    /private error|test-fixture-only/,
  );
  await app.close();
  app = await createRuntime(env);
  await assert.rejects(send("no retry"), /COOLDOWN/);
  assert.equal(calls.length, 5);
  console.log(
    "PASS DSH context after restart, routing, new conversation, correction, forgetting, cooldown",
  );
  globalThis.fetch = previous;
  await exerciseDisconnect(env, synthetic);
} finally {
  globalThis.fetch = previous;
  await app?.close();
  await rm(root, { recursive: true, force: true });
}
