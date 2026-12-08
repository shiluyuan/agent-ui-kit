import assert from "node:assert/strict";
import test from "node:test";
import { createCheckpoint, restoreCheckpoint, replayEvents } from "../dist/core/index.js";
import { id, seal } from "./support/scenario.mjs";

test("OpenMausBot projection honors item identity and whole output and omits private, synthetic and unauthorized data", async () => {
  const { projectMausEvent } = await import("../dist/adapters/openmausbot.js");
  const context = { runId: "chat", messageId: "reply" };
  const frames = [
    { type: "turn.started", provider: "grok" },
    { type: "content.delta", streamKind: "assistant_text", delta: "partial" },
    {
      type: "item.started",
      itemId: "tool",
      itemType: "tool",
      title: "Build",
      input: "private",
    },
    { type: "item.output", itemId: "tool", itemType: "tool", text: "part" },
    {
      type: "item.output",
      itemId: "tool",
      itemType: "tool",
      text: "whole result",
      whole: true,
    },
    {
      type: "item.completed",
      itemId: "tool",
      itemType: "tool",
      ok: true,
      output: "internal",
    },
    {
      type: "item.completed",
      itemId: "reply",
      itemType: "assistant_text",
      text: "answer",
    },
    { type: "turn.completed", ok: true },
  ];
  const projected = frames.flatMap((f) =>
    projectMausEvent(
      { ...f, raw: { payload: "private" } },
      { ...context, publishCommandOutput: true },
    ),
  );
  const state = replayEvents(
    id,
    seal(projected.map((e) => [e.type, e.data, e.runId])),
  );
  assert.equal(state.runs.get("chat").status, "succeeded");
  assert.deepEqual(
    [...state.entries.values()]
      .filter((e) => e.kind === "message")
      .map((e) => e.text),
    ["answer"],
  );
  assert.equal(
    [...state.entries.values()].find((e) => e.kind === "terminal").value.text,
    "whole result",
  );
  assert.doesNotMatch(JSON.stringify(projected), /private|internal/);
  assert.deepEqual(
    projectMausEvent(
      { type: "turn.completed", synthetic: true, ok: false },
      context,
    ),
    [{ type: "run.status", runId: "chat", data: { status: "failed" } }],
  );
  assert.deepEqual(projectMausEvent(frames[4], context), []);
  assert.deepEqual(
    projectMausEvent({ ...frames[1], synthetic: true }, context),
    [],
  );
  assert.deepEqual(
    projectMausEvent({ ...frames[1], streamKind: "reasoning_text" }, context),
    [],
  );
});

test("OpenMausBot cancellation settles only the stopped turn and survives replay", async () => {
  const { projectMausEvent } = await import("../dist/adapters/openmausbot.js");
  for (const ok of [true, false]) {
    const [end] = projectMausEvent(
      { type: "turn.completed", ok, stopReason: "cancelled" }, { runId: "a" },
    );
    const frames = seal([
      ["run.started", {}, "a"], ["run.started", {}, "b"],
      ["message.delta", { messageId: "m", role: "assistant", text: "partial" }, "a"],
      ["tool.started", { callId: "tool", name: "Read" }, "a"],
      ["tool.started", { callId: "tool", name: "Read" }, "b"],
      ["approval.requested", { requestId: "q", title: "Continue?", options: [
        { id: "yes", label: "Allow", effect: "allow", scope: "once" },
      ] }, "a"],
      [end.type, end.data, end.runId],
    ]);
    const live = replayEvents(id, frames);
    for (const state of [live, restoreCheckpoint(id, createCheckpoint(live))]) {
      assert.equal(state.runs.get("a").status, "cancelled");
      assert.equal(state.runs.get("b").status, "running");
      const entries = [...state.entries.values()];
      assert.deepEqual(entries.map(e => e.status), ["interrupted", "unknown", "running", "expired"]);
      assert.equal(entries[0].text, "partial");
    }
  }
});
