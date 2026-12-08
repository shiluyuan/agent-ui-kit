import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import assert from "node:assert/strict";
import test from "node:test";
import { applyEvents, createCheckpoint, restoreCheckpoint, replayEvents } from "../dist/core/index.js";
import { projectKernelEvent } from "../dist/adapters/kernel.js";
import { id, seal, view, comparable, fact } from "./support/scenario.mjs";

test("workspace patches, command output and engine options project, replay and render independently", async () => {
  const rows = seal([
    ["run.started", { engine: "acp-v1" }],
    ["run.capabilities", { enabled: ["file-diffs", "session-options"] }],
    [
      "run.options",
      { modes: [{ id: "review", label: "Review" }], currentModeId: "review" },
    ],
    ["run.options", { commands: [{ id: "info", label: "Info" }] }],
    [
      "diff.updated",
      {
        changeId: "change",
        path: "note",
        oldText: "old",
        newText: "new",
        truncated: false,
      },
    ],
    [
      "diff.updated",
      {
        changeId: "change",
        path: "note",
        patch: "@@ next patch @@",
        truncated: false,
      },
    ],
    [
      "terminal.output",
      { terminalId: "cmd", text: "obsolete", mode: "delta", truncated: false },
    ],
    [
      "terminal.output",
      {
        terminalId: "cmd",
        text: "final command output",
        mode: "snapshot",
        truncated: false,
      },
    ],
    ["run.status", { status: "succeeded" }],
  ]);
  for (const e of rows.slice(1, -1)) {
    const mapped = projectKernelEvent(
      fact(
        e.type === "run.capabilities" ? "capabilities.updated" : e.type,
        e.data,
      ),
    );
    assert.deepEqual(mapped, [{ runId: "chat", type: e.type, data: e.data }]);
  }
  const state = replayEvents(id, rows);
  assert.deepEqual(
    comparable(restoreCheckpoint(id, createCheckpoint(state))),
    comparable(state),
  );
  const run = state.runs.get("chat");
  assert.equal(run.options.currentModeId, "review");
  assert.equal(run.options.commands[0].id, "info");
  assert.doesNotMatch(view(state), /next patch|final command output/);
  assert.match(
    view(state, { display: { diffs: "summary", terminal: "detailed" } }),
    /next patch/,
  );
  assert.match(
    view(state, { display: { diffs: "hidden", terminal: "detailed" } }),
    /final command output/,
  );
  const terminal = rows.at(-2);
  assert.throws(
    () => applyEvents(state, [{ ...terminal, id: "late", sequence: 20 }]),
    /after closure/,
  );
  const growing = seal([
    [
      "terminal.output",
      {
        terminalId: "cmd",
        text: "😀".repeat(32768),
        mode: "snapshot",
        truncated: false,
      },
    ],
    [
      "terminal.output",
      { terminalId: "cmd", text: "x", mode: "delta", truncated: false },
    ],
  ]);
  const tail = [...replayEvents(id, growing).entries.values()][0].value;
  assert.ok(
    tail.truncated && tail.text.endsWith("x") && tail.text.isWellFormed(),
  );
  const { RunOptions } = await import("../dist/react/index.js");
  const options = { ...run.options, models: [{ id: "m", label: "Model A" }] };
  const render = (props) =>
    renderToStaticMarkup(
      React.createElement(RunOptions, { options, ...props }),
    );
  assert.doesNotMatch(render({}), /select|button/);
  assert.match(render({ onModeChange() {}, onCommand() {} }), /Review/);
  assert.doesNotMatch(render({ onCommand() {} }), /select/);
});
