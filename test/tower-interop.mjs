// Run with Tower's dependencies installed and a Node TypeScript loader.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { restoreCheckpoint } from "@shiluyuan/agent-ui-kit/core";
import { openJournal } from "../examples/sqlite-host.mjs";

async function readFrames(path) {
  return (await readFile(path, "utf8")).trim().split("\n").map(JSON.parse);
}

// Present the unmodified, recorded upstream notifications over Codex's stdio protocol.
async function replay(path) {
  const frames = await readFrames(path);
  const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
  for await (const line of createInterface({ input: process.stdin })) {
    const rpc = JSON.parse(line);
    if (rpc.id === undefined) continue;
    const reply = (result) => send({ id: rpc.id, result });
    if (rpc.method === "thread/start") reply({ thread: { id: "thread-1" } });
    else if (rpc.method === "turn/start") {
      reply({ turn: { id: "turn-1" } });
      for (const frame of frames) send(frame);
    } else reply({});
  }
}

async function compare() {
  const root = resolve(process.env.TOWER_REPO);
  const kernel = resolve(process.env.KERNEL_REPO ?? "../agent-kernel");
  const load = (root, path) => import(pathToFileURL(join(root, path)));
  const { ChatReducer } = await load(root, "packages/shared/src/chat.ts");
  const { CodexAppServerNormalizer } = await load(
    root,
    "packages/server/src/adapter/codex-app-server-normalize.ts",
  );
  const { createKernelClient } = await load(kernel, "bindings/node/index.mjs");
  function towerBlocks(frames) {
    const reducer = new ChatReducer(),
      parser = new CodexAppServerNormalizer();
    for (const frame of frames) {
      for (const event of parser.normalize(frame).events) reducer.push(event);
    }
    return reducer.messages.flatMap((message) => message.blocks ?? []);
  }
  if (process.env.TOWER_CODEX_TRACE) {
    assert.ok(process.env.TOWER_EXPECT_TEXT);
    const blocks = towerBlocks(await readFrames(process.env.TOWER_CODEX_TRACE));
    assert.deepEqual(
      blocks.filter((b) => b.t === "text").map((b) => b.content),
      [process.env.TOWER_EXPECT_TEXT],
    );
  }
  const path = join(
    root,
    "packages/server/test/fixtures/codex-app-server-events.jsonl",
  );
  const blocks = towerBlocks(await readFrames(path));
  const dir = await mkdtemp(join(tmpdir(), "tower-interop-"));
  const db = new DatabaseSync(":memory:"),
    journal = openJournal(db);
  let worker;
  try {
    const config = join(dir, "worker.json");
    await writeFile(
      config,
      JSON.stringify({
        workspaces: { project: dir },
        policies: {
          default: {
            workspaces: ["project"],
            backends: ["codex"],
            capabilities: ["stream", "file-diffs", "terminal-output"],
          },
        },
        backends: {
          codex: {
            command: process.execPath,
            args: [fileURLToPath(import.meta.url), "--replay", path],
          },
        },
      }),
    );
    worker = await createKernelClient({
      binary:
        process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel"),
      config,
      commitEvent: (event) => {
        journal.commitFact(event);
      },
    });
    await worker.start({
      executionId: "e",
      sessionId: "s",
      runId: "r",
      epoch: "1",
      workspaceRef: "project",
      policyRef: "default",
      backend: "codex",
      input: "Replay",
      requiredCapabilities: [],
    });
    assert.equal((await worker.completion).data.outcome, "succeeded");
    const { checkpoint } = journal.snapshot("s");
    const entries = [...restoreCheckpoint("s", checkpoint).entries.values()];
    const actual = entries.filter((e) => e.kind === "tool").map((e) => e.id);
    // Tower splits one fileChange into per-file tool cards. Kernel attaches diffs to the parent.
    const expected = blocks
      .filter((b) => b.t === "tool")
      .map((b) =>
        b.cls === "edit" ? b.toolId.replace(/#\d+$/, "") : b.toolId,
      );
    assert.deepEqual(actual, [...new Set(expected)]);
    assert.deepEqual(
      entries.filter((e) => e.kind === "message").map((e) => e.text),
      blocks.filter((b) => b.t === "text").map((b) => b.content),
    );
    for (const kind of ["reasoning", "activity", "diff", "terminal", "usage"])
      assert.ok(
        entries.some((e) => e.kind === kind),
        kind,
      );
    const events = db
      .prepare("SELECT frame FROM public_events ORDER BY seq")
      .all()
      .map((row) => JSON.parse(row.frame));
    assert.ok(
      events.some(
        (e) => e.type === "reasoning.delta" && e.data.text === "检查项目",
      ),
    );
    assert.equal(entries.find((e) => e.id === "web-1").status, "succeeded");
    console.log(
      "PASS Tower native normalizer and Kernel replay: message, summary, plan, command, diff, MCP, web search and usage.",
    );
  } finally {
    await worker?.close();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--replay") await replay(process.argv[3]);
else await compare();
