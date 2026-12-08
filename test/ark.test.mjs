import assert from "node:assert/strict";
import test from "node:test";
import { replayEvents } from "../dist/core/index.js";
import { id, seal, view } from "./support/scenario.mjs";

test("project Ark source payloads using per-bot runs and the source outbox revision", async () => {
  const { projectArk } = await import("../examples/ark-events.mjs");
  const job = {
      id: "j",
      title: "File",
      status: "queued",
      progress: "ok",
      revision: 1,
      appliedRevision: 0,
    },
    drafts = [];
  function add(type, payload, runId) {
    drafts.push(
      ...projectArk(type, payload, {
        runId,
        originRunId: "a",
        sourceSequence: drafts.length + 1,
      }),
    );
  }
  add("run.started", { botId: "bot-A" }, "a");
  add("run.started", { botId: "bot-B" }, "b");
  for (const text of ["你", "你好"])
    add(
      "message.delta",
      { messageId: "m", role: "assistant", content: text },
      "a",
    );
  add(
    "message.committed",
    {
      message: {
        id: "accepted:j",
        role: "assistant",
        content: "Receiving job",
      },
    },
    null,
  );
  add("job.created", { job }, "a");
  add(
    "message.committed",
    { message: { id: "later", role: "user", content: "Later chat" } },
    null,
  );
  add("job.updated", { job: { ...job, status: "running" } });
  add("job.updated", { job: { ...job, status: "waiting_input" } });
  const s = replayEvents(
      id,
      seal(drafts.map((x) => [x.type, x.data, x.runId])),
    ),
    html = view(s);
  assert.equal(s.runs.get("b").meta.agentId, "bot-B");
  assert.ok(html.includes("你好") && !html.includes("你你好"));
  assert.ok(
    html.indexOf("Receiving job") < html.indexOf("File") &&
      html.indexOf("File") < html.indexOf("Later chat"),
  );
});

test("Ark emits only persisted artifact identity, version and task ownership", async () => {
  const { projectArk } = await import("../examples/ark-events.mjs");
  const draft = projectArk(
    "artifact.version.ready",
    {
      artifact: {
        id: "file",
        currentVersion: 2,
        name: "report.md",
        mimeType: "text/markdown",
        jobId: "job",
        privatePath: "/host/private",
      },
    },
    { runId: null },
  );
  assert.deepEqual(draft, [
    {
      type: "artifact.saved",
      runId: null,
      data: {
        artifactId: "file",
        version: 2,
        title: "report.md",
        mediaType: "text/markdown",
        taskId: "job",
      },
    },
  ]);
});
