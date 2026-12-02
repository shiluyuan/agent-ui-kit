import test from "node:test";
import assert from "node:assert/strict";
import {
  replayEvents,
  resolveDisplay,
  selectTimeline,
  selectFlowPresentation,
  createCheckpoint,
  restoreCheckpoint,
} from "@shiluyuan/agent-ui-kit/core";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AgentUI,
  Conversation,
  PendingList,
} from "@shiluyuan/agent-ui-kit/react";

const prompt = {
  requestId: "q",
  title: "Choose format",
  questions: [{ id: "f", kind: "text", prompt: "Format?", required: true }],
};
const approval = {
  requestId: "p",
  title: "Allow export",
  options: [
    { id: "once", label: "Allow once", scope: "once", effect: "allow" },
  ],
};
const ext = {
  kind: "plot",
  entityId: "1",
  payload: { points: 3 },
  revision: 1,
};
const records = [
  ["run.started", {}],
  ["run.started", { parentRunId: "main" }, "child"],
  ["approval.requested", approval, "child"],
  ["interaction.requested", prompt, "child"],
  [
    "message.completed",
    {
      messageId: "note",
      text: "Working note",
      role: "assistant",
      phase: "commentary",
    },
  ],
  ["tool.started", { callId: "lookup", name: "lookup" }],
  [
    "reasoning.completed",
    {
      messageId: "summary",
      text: "Authorized summary",
      visibility: "public-summary",
    },
  ],
  ["tool.started", { callId: "other", name: "another" }, "child"],
  [
    "artifact.saved",
    {
      artifactId: "asset",
      title: "Final artifact",
      version: 1,
      mediaType: "text/plain",
    },
  ],
  ["extension.published", { ...ext, namespace: "allowed.view" }],
  [
    "extension.published",
    { ...ext, namespace: "ignored.view", fallback: "Other app panel" },
  ],
  [
    "message.completed",
    { messageId: "final", text: "Final reply", role: "assistant" },
  ],
];
const events = records.map(([type, data, runId = "main"], i) => ({
  version: 1,
  sessionId: "s",
  sequence: i + 1,
  id: "e" + i,
  runId,
  createdAt: "2026-12-01T00:00:00Z",
  type,
  data,
}));
const state = replayEvents("s", events);
const h = React.createElement;
test("compact and detailed preserve all facts and keep child prompts available when paged", () => {
  const before = createCheckpoint(state);
  for (const s of [state, restoreCheckpoint("s", before)]) {
    const compact = selectTimeline(s, { preset: "compact", limit: 1 });
    assert.deepEqual(
      compact.rows.map((r) => r.entry.kind),
      ["approval", "interaction", "message"],
    );
    assert.ok(compact.hasEarlier);
    const detailed = selectTimeline(s, {
      preset: "detailed",
      display: { processGroups: "collapsed", extensions: ["allowed.view"] },
      customExtensions: true,
    });
    assert.deepEqual(
      detailed.rows
        .filter((r) => r.kind === "process")
        .map((r) => [r.runId, r.entries.map((e) => e.kind)]),
      [
        ["main", ["tool", "reasoning"]],
        ["child", ["tool"]],
      ],
    );
    assert.deepEqual(
      detailed.rows
        .filter((r) => r.entry?.kind === "extension")
        .map((r) => r.entry.value.namespace),
      ["allowed.view"],
    );
    assert.deepEqual(createCheckpoint(s), before);
  }
});
test("a custom card cannot bypass hidden families, namespace selection, or request routing", () => {
  const seen = [];
  const display = { extensions: ["allowed.view"], approvals: "host" };
  const markup = renderToStaticMarkup(
    h(
      AgentUI,
      { preset: "compact", display },
      h(Conversation, {
        state,
        renderEntry: (e) => {
          seen.push(e.kind);
          if (e.kind === "extension") return e.value.namespace;
        },
      }),
    ),
  );
  assert.doesNotMatch(markup, /Other app panel|Working note|Allow export/);
  assert.match(markup, /Choose format/);
  assert.match(markup, /allowed.view/);
  assert.ok(!seen.includes("tool") && !seen.includes("approval"));
  const inbox = renderToStaticMarkup(
    h(
      AgentUI,
      { preset: "compact", display },
      h(PendingList, { state, routedOnly: true }),
    ),
  );
  assert.match(inbox, /Allow export/);
  assert.doesNotMatch(inbox, /Choose format/);
  const nested = resolveDisplay(
    { display: { usage: "summary" } },
    resolveDisplay({ preset: "compact" }),
  );
  assert.equal(nested.tools, "hidden");
  assert.equal(nested.usage, "summary");
  assert.equal(
    resolveDisplay(
      { preset: "detailed", display: { tools: "summary" } },
      nested,
    ).activities,
    "detailed",
  );
});
test("artifact-only views can select exactly one family and route inline work to one inbox", () => {
  const view = selectTimeline(state, {
    display: { entries: ["artifact"], approvals: "host", interactions: "host" },
  });
  assert.deepEqual(
    view.rows.map((r) => r.entry.kind),
    ["artifact"],
  );
  assert.deepEqual(
    view.inbox.map((e) => e.kind),
    ["approval", "interaction"],
  );
  const inline = selectTimeline(state, { display: { entries: [] } });
  assert.deepEqual(
    inline.rows.map((r) => r.entry.kind),
    ["approval", "interaction"],
  );
});
test("optional parameters inherit defaults without losing an actionable prompt", () => {
  const inherited = resolveDisplay({ display: { approvals: "host" } });
  const view = selectTimeline(
    state,
    { display: { approvals: undefined, interactions: undefined } },
    inherited,
  );
  assert.deepEqual(
    view.inbox.map((e) => e.kind),
    ["approval"],
  );
  assert.ok(view.rows.some((r) => r.entry?.kind === "interaction"));
});

test("phase-specific views follow replay and keep concurrent run choices independent", () => {
  const views = {
    default: { preset: "compact", display: { tools: "summary" } },
    waiting: { display: { approvals: "host", interactions: "host" } },
    failed: { preset: "detailed" },
  };
  const project = (s, run) => selectFlowPresentation(s, views, run);
  assert.equal(project(replayEvents("s", [])).phase, "idle");
  for (const s of [state, restoreCheckpoint("s", createCheckpoint(state))]) {
    const { phase, presentation } = project(s);
    assert.equal(phase, "waiting");
    assert.equal(project(s, "main").phase, "active");
    assert.equal(project(s, "child").phase, "waiting");
    assert.equal(project(s, "unknown").phase, "idle");
    assert.equal(selectTimeline(s, presentation).inbox.length, 2);
    assert.equal(presentation.display.tools, "summary");
  }
  const ending = (status) => ({
    ...events[0],
    id: "end",
    sequence: 2,
    type: "run.status",
    data: { status },
  });
  assert.equal(
    project(replayEvents("s", [events[0], ending("succeeded")])).phase,
    "finished",
  );
  assert.equal(
    project(replayEvents("s", [events[0], ending("paused")])).phase,
    "paused",
  );
  const recovered = replayEvents("s", [
    events[0],
    ending("failed"),
    { ...events[0], id: "next-start", sequence: 3, runId: "next" },
    { ...ending("succeeded"), id: "next-end", sequence: 4, runId: "next" },
  ]);
  assert.equal(project(recovered).phase, "finished");
  assert.equal(project(recovered, "main").phase, "failed");
  assert.equal(
    project(replayEvents("s", [events[0], ending("failed")])).presentation
      .preset,
    "detailed",
  );
});
