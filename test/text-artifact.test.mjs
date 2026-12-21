import test from "node:test";
import assert from "node:assert/strict";
import {
  checkTextHistory,
  reviseTextArtifact,
  agentDiagnostics,
  artifactTextLimit,
  replayEvents,
} from "@shiluyuan/agent-ui-kit/core";

const history = Object.freeze([
  Object.freeze({ version: 1, text: "原始报告" }),
]);
test("document changes use one base, preserve old versions and restore by appending", () => {
  const next = reviseTextArtifact(history, { baseVersion: 1, text: "新报告" });
  assert.equal(next.status, "saved");
  assert.deepEqual(next.history, [...history, { version: 2, text: "新报告" }]);
  assert.equal(
    reviseTextArtifact(next.history, { baseVersion: 1, text: "另一份报告" })
      .status,
    "conflict",
  );
  assert.equal(
    reviseTextArtifact(next.history, { baseVersion: 1, restore: 1 }).status,
    "conflict",
  );
  const reset = reviseTextArtifact(next.history, {
    baseVersion: 2,
    restore: 1,
  });
  assert.deepEqual(reset.history.at(-1), {
    version: 3,
    text: "原始报告",
    restoredFrom: 1,
  });
  assert.equal(
    reviseTextArtifact(reset.history, { baseVersion: 3, text: "原始报告" })
      .status,
    "unchanged",
  );
  assert.equal(
    reviseTextArtifact(reset.history, { baseVersion: 3, restore: 1 }).history,
    reset.history,
  );
});

test("reject invalid history, ambiguous edits, missing versions and malformed payloads", () => {
  for (const bad of [
    null,
    [],
    new Array(1),
    [{ version: 2, text: "a" }],
    [...history, { version: 2, text: "different", restoredFrom: 1 }],
    [{ version: 1, text: "a", restoredFrom: 1 }],
  ]) {
    assert.throws(() => checkTextHistory(bad));
  }
  for (const change of [
    null,
    {},
    { text: "bad", restore: 1 },
    { restore: 0 },
    { restore: 2 },
    { restore: 1.5 },
    { restore: "1" },
    { text: 0 },
    { text: " " },
    { text: "a\r" },
    { text: "a\x00" },
    { text: "a".repeat(artifactTextLimit + 1) },
    { baseVersion: 0, text: "a" },
  ])
    assert.throws(() =>
      reviseTextArtifact(history, { baseVersion: 1, ...change }),
    );
});

test("diagnostics exclude identifiers, message text and tool payloads, and retain token units", () => {
  const secret = "PRIVATE-DO-NOT-SEND";
  const state = replayEvents(
    secret,
    [
      ["run.started", {}],
      ["tool.input.ready", { callId: secret, name: secret, input: { secret } }],
      ["tool.completed", { callId: secret, status: "failed", error: secret }],
      [
        "message.completed",
        { messageId: "m", role: "assistant", text: secret },
      ],
      [
        "usage.observed",
        {
          observationId: "usage",
          provider: secret,
          revision: 1,
          mode: "snapshot",
          scope: "run",
          counts: { input: "99000000000000001", output: null },
        },
      ],
    ].map(([type, data], i) => ({
      type,
      data,
      sessionId: secret,
      runId: secret,
      sequence: i + 1,
      id: "e" + i,
      version: 1,
      createdAt: "2026-06-18T00:00:00.000Z",
    })),
  );
  const info = agentDiagnostics(state, {
    toolMs: 0,
    userWaitMs: -1,
    modelMs: [100.7, Infinity],
    secret,
  });
  assert.deepEqual(info.timings, {
    toolMs: 0,
    userWaitMs: null,
    modelMs: [101, null],
  });
  assert.equal(info.usage[0].input, "99000000000000001");
  assert.equal(info.usage[0].total, null);
  assert.equal(info.tools.failed, 1);
  assert.equal(JSON.stringify(info).includes(secret), false);
});
