// Interleave four independent product runs in one host session. Use synthetic,
// native-shaped frames here. Tests against the upstream sources are separate.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { openJournal } from "../examples/sqlite-host.mjs";
import { openBrowserHost } from "./browser-host.mjs";
import { projectTowerEvent } from "@shiluyuan/agent-ui-kit/adapters/tower";
import { projectLoomEvent } from "@shiluyuan/agent-ui-kit/adapters/loom";
import { createMriTurnAdapter } from "@shiluyuan/agent-ui-kit/adapters/mri";
import { projectBlenderEvent } from "@shiluyuan/agent-ui-kit/adapters/blender";
import { restoreCheckpoint, replayEvents } from "@shiluyuan/agent-ui-kit/core";

const sessionId = "desk";
const db = new DatabaseSync(":memory:"),
  journal = openJournal(db);
const host = await openBrowserHost({
  sessionId,
  journal,
  app: "test/product-flows-app.jsx",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
});
const context = (runId) => ({ sessionId, runId, projectId: "test" });
const mri = createMriTurnAdapter({ ...context("mri"), turnId: "t" });
const writers = {
  mri,
  loom: (row) =>
    projectLoomEvent(row, { organizationId: "o", taskId: "t", runId: "loom" }),
  blender: (event) => projectBlenderEvent(event, context("blender")),
  tower: (row, state) => projectTowerEvent(row, { ...context("tower"), state }),
};
function send(runId, seq, frame) {
  const info = {
    runId,
    streamId: runId + "-epoch",
    sequence: String(seq),
    frame,
  };
  const events = journal.commitSource(sessionId, info, writers[runId]);
  assert.ok(events.length, runId + " " + seq);
  assert.deepEqual(
    journal.commitSource(sessionId, info, () =>
      assert.fail("repeated projection"),
    ),
    [],
  );
  host.flush();
}
const loom = (seq, type, payload) =>
  send("loom", seq, {
    id: "l" + seq,
    sequence: String(seq),
    run_id: "loom",
    type,
    payload,
  });
const tower = (seq, event) =>
  send("tower", seq, { t: "agent_event", sessionId, event });
const pilot = (seq, type, payload) =>
  send("blender", seq, {
    schemaVersion: 1,
    ...context("blender"),
    seq,
    type,
    payload,
  });
const scan = (id, kind, text) =>
  send("mri", id, {
    id,
    kind,
    project: "test",
    session: sessionId,
    data: { turn: "t", text },
  });
try {
  journal.publish(sessionId, { type: "run.started", runId: "tower", data: {} });
  scan(3, "turn.user", "检查合成数据");
  scan(5, "turn.started", "");
  loom(1, "run.started", {
    engine: "codex",
    agentId: "a",
    agentName: "Writer",
  });
  pilot(1, "run.status", { status: "running" });
  tower(1, { t: "text_delta", delta: "处理中" });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  const errors = [],
    cursors = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/stream") cursors.push(u.searchParams.get("after"));
  });
  const wait = async () => {
    const through = journal.snapshot(sessionId).cursor;
    await page.waitForFunction(
      (through) =>
        document.querySelector('output[data-connection="connected"]')
          ?.textContent === through,
      through,
    );
  };
  const action = (name) => page.locator('[data-action="' + name + '"]').click();
  await page.goto(host.url);
  await wait();
  const draft = page.locator("textarea");
  await draft.fill("留在这里的草稿");
  await action("main");
  loom(4, "message.delta", { text: "草案" });
  pilot(3, "message.delta", { itemId: "m", delta: "准备场景" });
  await wait();
  assert.equal(cursors.length, 1);
  await action("collapse");
  const before = journal.snapshot(sessionId).cursor;
  host.disconnectStreams();
  scan(9, "turn.done", "批次已完成");
  tower(2, { t: "text", delta: "文件已核对" });
  journal.publish(sessionId, {
    type: "run.status",
    runId: "tower",
    data: { status: "succeeded" },
  });
  loom(7, "run.completed", { status: "succeeded", output: "报告已修订" });
  pilot(6, "message.completed", { itemId: "m", text: "场景已导出" });
  pilot(7, "run.status", { status: "succeeded" });
  await wait();
  assert.ok(cursors.length >= 2 && BigInt(cursors[1]) >= BigInt(before));
  await action("expand");
  await action("side");
  await page.setViewportSize({ width: 360, height: 744 });
  assert.equal(await draft.inputValue(), "留在这里的草稿");
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await wait();
    }
    for (const answer of [
      "批次已完成",
      "文件已核对",
      "报告已修订",
      "场景已导出",
    ]) {
      const row = page.getByText(answer, { exact: true });
      await row.waitFor();
      assert.equal(await row.count(), 1);
    }
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
  }
  const state = restoreCheckpoint(
    sessionId,
    journal.snapshot(sessionId).checkpoint,
  );
  assert.deepEqual(
    state.entries,
    replayEvents(sessionId, journal.readPage(sessionId).events).entries,
  );
  for (const id of Object.keys(writers))
    assert.equal(state.runs.get(id).status, "succeeded");
  assert.deepEqual(errors, []);
  console.log(
    "4 product runs, %d public events, reconnect/reload, 360px and 1280px passed",
    state.sequence,
  );
} finally {
  await browser.close();
  await host.close();
  db.close();
}
