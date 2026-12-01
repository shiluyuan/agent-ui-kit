import assert from "node:assert/strict";
import test from "node:test";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createConversation, applyEvents } from "@shiluyuan/agent-ui-kit/core";
import { projectMriEvent } from "@shiluyuan/agent-ui-kit/adapters/mri";
import {
  projectLoomArtifact,
  projectLoomTool,
} from "@shiluyuan/agent-ui-kit/adapters/loom";
import {
  AgentUI,
  ReasoningCard,
  ToolCallCard,
  ArtifactCard,
} from "@shiluyuan/agent-ui-kit/vue";

const ctx = { projectId: "p", sessionId: "s", turnId: "turn", runId: "r" };
const mri = (kind, data, opts = {}) =>
  projectMriEvent(
    { project: "p", session: "s", kind, data: { turn: "turn", ...data } },
    { ...ctx, ...opts },
  );
const entries = (drafts) => [
  ...applyEvents(
    createConversation("s"),
    drafts.map((d, i) => ({
      ...d,
      version: 1,
      id: "e" + i,
      sessionId: "s",
      sequence: i + 1,
      createdAt: "2026-12-01T00:00:00Z",
    })),
  ).entries.values(),
];

test("Loom preserves committed versions and omits raw and encrypted Codex item fields", () => {
  const record = {
    kind: "artifact",
    organizationId: "org",
    id: "a",
    version: 8,
    data: { name: "report", mimeType: "text/html", content: "private" },
  };
  assert.deepEqual(
    projectLoomArtifact(record, { organizationId: "other", runId: null }),
    [],
  );
  assert.deepEqual(
    projectLoomArtifact(record, { organizationId: "org", runId: null })[0].data,
    { artifactId: "a", version: 8, title: "report", mediaType: "text/html" },
  );
  const item = {
    type: "reasoning",
    id: "same",
    summary: [
      { type: "summary_text", text: "public" },
      { type: "text", text: "private" },
    ],
    encrypted_content: "private",
  };
  const tool = (type, data) =>
    projectLoomTool(type, { toolCallId: "same", ...data }, { runId: "r" });
  assert.deepEqual(
    tool("tool.started", { name: "reasoning", input: item }),
    [],
  );
  assert.equal(tool("tool.completed", { result: item })[0].data.text, "public");
  const output = tool("tool.completed", {
    result: { type: "exec", content: "private" },
    status: "unexpected",
  })[0].data;
  assert.equal(output.status, "unknown");
  assert.ok(!JSON.stringify(output).includes("private"));
});

test("MRI requires a scoped archive, a supported version, and explicit public reasoning", () => {
  const d = {
    id: "a",
    project: "p",
    kind: "document",
    title: "image",
    execution: {
      session: "s",
      turn: "turn",
      files: [{ role: "deliverable", mime: "image/png" }],
    },
  };
  const [archive] = mri("artifact.published", d);
  assert.deepEqual(archive.data, {
    artifactId: "a",
    version: 1,
    title: "image",
    mediaType: "image/png",
  });
  for (const change of [
    { project: "other" },
    { execution: { session: "x", turn: "turn" } },
    { execution: { session: "s", turn: "x" } },
    { kind: "analysis" },
  ])
    assert.deepEqual(mri("artifact.published", { ...d, ...change }), []);
  assert.equal(
    mri(
      "artifact.published",
      { ...d, kind: "analysis" },
      { artifactVersion: 3 },
    )[0].data.version,
    3,
  );
  assert.deepEqual(
    mri("reasoning.delta", {
      source: "provider-visible",
      message: "z",
      text: "private",
    }),
    [],
  );
  assert.deepEqual(mri("agent.progress", { phase: "thinking" }), []);
  assert.deepEqual(
    mri("reasoning.completed", {
      source: "summary",
      message: "z",
      turn: "other",
      text: "public",
    }),
    [],
  );
});

test("MRI correlates input fragments with native calls, preserves truncation and keeps failures distinct", () => {
  const ids = { runtimeCall: "runtime", call: "uuid", name: "lookup" },
    details = { includeToolDetails: true };
  const events = [
    ...mri("tool.input.delta", { ...ids, text: '{"n":' }, details),
    ...mri("tool.input.completed", { ...ids, text: '{"n":1}' }, details),
    ...mri("tool.started", ids),
    ...mri("tool.progress", { ...ids, message: "Reading" }),
    ...mri(
      "tool.failed",
      {
        ...ids,
        message: "Unavailable",
        output: { text: "partial", truncated: true },
      },
      details,
    ),
  ];
  const [row] = entries(events);
  assert.equal(row.kind, "tool");
  assert.equal(row.id, "runtime");
  assert.equal(row.status, "failed");
  assert.deepEqual(row.output, { text: "partial", truncated: true });
  assert.equal(
    mri("tool.completed", { ...ids, output: { text: "private" } })[0].data
      .output,
    undefined,
  );
});

test("Vue cards render escaped public text without an open action and inherit nested display overrides", async () => {
  const [reason, tool, file] = entries([
    {
      runId: "r",
      type: "reasoning.completed",
      data: {
        messageId: "m",
        text: "<private-tag>",
        visibility: "public-summary",
      },
    },
    {
      runId: "r",
      type: "tool.completed",
      data: { callId: "b", name: "Read", status: "succeeded", output: false },
    },
    {
      runId: "r",
      type: "artifact.saved",
      data: {
        artifactId: "a",
        version: 3,
        title: "Report",
        mediaType: "text/html",
      },
    },
  ]);
  const html = await renderToString(
    createSSRApp({
      render: () =>
        h(
          AgentUI,
          { display: { reasoning: "hidden" }, labels: { summary: "摘要" } },
          () => [
            h(ReasoningCard, { entry: reason }),
            h(AgentUI, { display: { reasoning: "expanded" } }, () =>
              h(ReasoningCard, { entry: reason }),
            ),
            h(ToolCallCard, { entry: tool, mode: "detailed" }),
            h(ArtifactCard, { entry: file, sessionId: "s" }),
          ],
        ),
    }),
  );
  assert.ok(
    html.includes("摘要") &&
      html.includes("false") &&
      html.includes("text/html · v3"),
  );
  assert.equal(html.split("&lt;private-tag&gt;").length, 2);
  assert.ok(!html.includes("<button") && !html.includes("<private-tag>"));
});

test("MRI turn failure interrupts partial summaries and unconfirmed tools without duplicating a reply", () => {
  const summary = { message: "m", text: "Public", source: "summary" };
  const frames = [
    ...mri("turn.started", {}),
    ...mri("reasoning.delta", summary),
    ...mri("tool.started", { call: "a", name: "lookup" }),
    ...mri("turn.failed", { reason: "timeout", message: "operator detail" }),
  ];
  const [reason, tool] = entries(frames);
  assert.equal(reason.status, "interrupted");
  assert.equal(tool.status, "unknown");
  assert.deepEqual(frames.at(-1).data, { status: "interrupted" });
  assert.deepEqual(mri("turn.done", { text: "duplicate final" })[0].data, {
    status: "succeeded",
  });
});
