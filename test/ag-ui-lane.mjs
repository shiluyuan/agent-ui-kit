// Called only after the official HttpAgent has checked transport, version,
// subagent ownership, stream grammar and termination.
import assert from "node:assert/strict";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
export function checkProjection(result) {
  if (result.outcome === "failed") return;
  const drafts = projectAgUiRun(result.events, {
    requestRunId: "request",
    steps: true,
  });
  assert.ok(
    drafts.some((d) => d.type === "run.status"),
    "Missing terminal projection",
  );
  const events = drafts.map((d, i) => ({
    ...d,
    version: 1,
    id: "e" + i,
    sequence: i + 1,
    sessionId: "sample",
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
  const view = replayEvents("sample", events);
  assert.ok(view.runs.size);
  if (result.runError !== undefined)
    assert.ok([...view.runs.values()].some((run) => run.status === "failed"));
  for (const d of drafts)
    if (d.type === "message.completed") {
      const msg = result.messages.find((m) => m.id === d.data.messageId);
      if (typeof msg?.content === "string")
        assert.equal(d.data.text, msg.content);
    }
  assert.equal(
    drafts.some((d) => d.type.startsWith("reasoning.")),
    false,
  );
}
