// Upstream schema + reducer comparison. Requires BLENDER_REPO and a TypeScript loader.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { projectBlenderEvent } from "@shiluyuan/agent-ui-kit/adapters/blender";
import { applyEvents, replayEvents } from "@shiluyuan/agent-ui-kit/core";
const moduleAt = (file) =>
  import(pathToFileURL(resolve(process.env.BLENDER_REPO, "packages/conversation", file)));
const { eventSchema } = await moduleAt("protocol.ts");
const { mergePilotEvents, reduceTimeline } = await moduleAt("timeline.ts");
const parts = process.env.ANSWER_FILE
  ? JSON.parse(readFileSync(process.env.ANSWER_FILE, "utf8"))
  : ["4", "2"];
const answer = parts.join("");
assert.equal(answer, "42");
const scope = { projectId: "p", sessionId: "s", runId: "r" };
const time = "2026-01-01T00:00:00.000Z";
const facts = [
  ["run.status", { status: "running" }],
  ["message.started", { itemId: "m", phase: "final_answer", text: "" }],
  ...parts.map((delta) => ["message.delta", { itemId: "m", delta }]),
  ["message.completed", { itemId: "m", text: answer }],
  ["run.status", { status: "succeeded" }],
].map(([type, payload], i) =>
  eventSchema.parse({ schemaVersion: 1, ...scope, seq: i + 1, time, type, payload }),
);
const journal = mergePilotEvents(facts.slice(0, 4), facts.slice(2));
assert.deepEqual(journal, facts);
const messages = reduceTimeline(journal).filter((item) => item.kind === "message");
assert.deepEqual(
  messages.map((item) => [item.status, item.text]),
  [["completed", answer]],
);
const frames = journal
  .flatMap((item) => projectBlenderEvent(item, scope))
  .map((e, i) => ({
    ...e,
    id: "e" + i,
    sequence: i + 1,
    sessionId: "s",
    createdAt: time,
    version: 1,
  }));
const state = replayEvents("s", frames);
assert.equal(applyEvents(state, frames), state);
assert.equal(state.runs.get("r").status, "succeeded");
assert.deepEqual(
  [...state.entries.values()].filter((x) => x.kind === "message").map((x) => x.text),
  [answer],
);
console.log(
  "PASS Blender Pilot schema, overlap recovery, native timeline and UI Kit agreement",
);
