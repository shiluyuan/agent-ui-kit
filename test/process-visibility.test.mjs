import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { processVisibility, Conversation } from "@shiluyuan/agent-ui-kit";
import * as core from "@shiluyuan/agent-ui-kit/core";
import * as vue from "@shiluyuan/agent-ui-kit/vue";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { createAgUiAdapter } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";

const source = {
  eventVersion: 1,
  scope: "run",
  executionId: "x",
  epoch: "e",
  runId: "r",
  sessionId: "s",
  runtimeSequence: "1",
};
const record = (type, text, visibility = "public-summary") => ({
  ...source,
  type,
  data: { text, messageId: "shared", visibility },
});
const event = (row, i) => ({
  ...row,
  version: 1,
  sequence: i + 1,
  sessionId: "s",
  id: "e" + i,
  createdAt: "2026-12-17T12:21:0" + i + ".321+08:00",
});
const facts = [
  record("reasoning.delta", "seen"),
  record("reasoning.delta", "private fragments", "private"),
  record("reasoning.completed", "seen once"),
  { ...source, type: "tool.started", data: { name: "count", callId: "t" } },
  {
    ...source,
    type: "message.completed",
    data: { messageId: "shared", text: "done", role: "assistant" },
  },
];
const events = facts.flatMap(projectKernelEvent).map(event);
const state = core.replayEvents("s", events);
const render = (state, preset) =>
  renderToStaticMarkup(React.createElement(Conversation, { state, preset }));
const renderVue = (entry) =>
  renderToString(
    createSSRApp({
      render: () =>
        h(vue.AgentUI, { preset: "professional" }, () =>
          h(vue.ReasoningCard, { entry }),
        ),
    }),
  );

test("a shared host policy selects four levels, defaulting safely for an unknown preference", () => {
  for (const match of [
    core.processVisibility,
    vue.processVisibility,
    processVisibility,
  ]) {
    for (const [i, level] of [
      "compact",
      "standard",
      "detailed",
      "professional",
    ].entries())
      assert.deepEqual(match(level), {
        level,
        showProcess: i > 0,
        expanded: i >= 2,
        diagnostics: i === 3,
      });
    for (const invalid of [null, undefined, "auto", "constructor", "__proto__"])
      assert.deepEqual(match(invalid), match("standard"));
  }
});

test("only marked summaries survive projection, streaming, checkpoint recovery and render", async () => {
  const unmarked = record("reasoning.completed", "unmarked");
  delete unmarked.data.visibility;
  assert.deepEqual(projectKernelEvent(unmarked), []);
  assert.deepEqual(projectKernelEvent(facts[1]), []);
  assert.throws(() => core.parseAgentEvent(event(unmarked, 0)));
  const checkpoint = core.createCheckpoint(state);
  assert.doesNotMatch(JSON.stringify(checkpoint), /private fragments/);
  for (const s of [state, core.restoreCheckpoint("s", checkpoint)]) {
    assert.match(render(s, "compact"), /done/);
    assert.doesNotMatch(render(s, "compact"), /seen once|count/);
    assert.match(render(s, "standard"), /seen once/);
    assert.doesNotMatch(render(s, "detailed"), /auk-process-time/);
    const markup = render(s, "professional");
    assert.match(markup, /seen once/);
    assert.match(markup, /04:21:00.321Z/);
    assert.match(markup, /04:21:02.321Z/);
    assert.equal((markup.match(/auk-process-time/g) || []).length, 2);
    assert.match(await renderVue([...s.entries.values()][0]), /04:21:00.321Z/);
  }
});

test("manually inserted untrusted reasoning is never upgraded to public on render, checkpoint or append", async () => {
  const item = [...state.entries.values()][0];
  for (const visibility of [undefined, "private"]) {
    const modified = {
      ...item,
      status: "streaming",
      text: "raw note",
      visibility,
    };
    const invalid = { ...state, entries: new Map([[item.key, modified]]) };
    assert.throws(() => core.createCheckpoint(invalid));
    assert.throws(() => core.applyEvents(invalid, [event(events[0], 5)]));
    assert.doesNotMatch(render(invalid, "professional"), /raw note/);
    assert.doesNotMatch(await renderVue(modified), /raw note/);
    assert.equal(
      core.selectTimeline(invalid, { preset: "professional" }).rows.length,
      0,
    );
  }
});

test("an upstream summary sharing a message ID cannot become answer text", () => {
  const adapt = createAgUiAdapter({ publicSummaries: true });
  adapt({ type: "RUN_STARTED", runId: "r" });
  const send = (type, delta, visibility) =>
    adapt({ type, messageId: "shared", delta, visibility });
  send("TEXT_MESSAGE_CONTENT", "answer");
  send("REASONING_MESSAGE_CONTENT", "note");
  assert.deepEqual(send("REASONING_MESSAGE_CONTENT", "secret", "private"), []);
  assert.equal(send("TEXT_MESSAGE_END")[0].data.text, "answer");
  assert.equal(send("REASONING_MESSAGE_END")[0].data.text, "note");
});
