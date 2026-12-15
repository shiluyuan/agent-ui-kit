import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
import { AgentUI, Conversation, RunTree, zhCN } from "@shiluyuan/agent-ui-kit/react";
import { id, seal } from "./support/scenario.mjs";

test("React localizes success on plans, steps, tasks, tools and runs without changing status codes", () => {
  const status = "succeeded";
  const state = replayEvents(id, seal([
    ["run.started", {}],
    ["activity.snapshot", { activityId: "p", revision: 1, kind: "plan", title: "Plan", status,
      steps: [{ id: "s", label: "Step", status }] }],
    ["task.linked", { taskId: "t", revision: 1, title: "Task", originRunId: "chat", status }],
    ["tool.completed", { callId: "c", name: "Tool", status }],
    ["run.status", { status }],
  ]));
  for (const [labels, text] of [[undefined, status], [zhCN, "已完成"], [{ succeeded: "Done" }, "Done"]]) {
    const html = renderToStaticMarkup(h(AgentUI, { labels, preset: "detailed" },
      h(Conversation, { state }), h(RunTree, { state })));
    const rendered = [...html.matchAll(/<small data-status="succeeded">([^<]+)<\/small>/g)];
    assert.deepEqual(rendered.map(match => match[1]), Array(5).fill(text));
  }
});
