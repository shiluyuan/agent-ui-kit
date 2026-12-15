import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
const post = (f) => process.stdout.write(JSON.stringify(f) + "\n");
for await (const line of createInterface({ input: process.stdin })) {
  const frame = JSON.parse(line);
  if (frame.op === "prepare")
    post({ op: "ready", version: 1, sessionId: randomUUID() });
  if (frame.op !== "run") continue;
  const input = frame.input;
  if (!input.includes("Synthetic note")) throw Error("No saved memory");
  const task = input.split("Current user message:\n").at(-1);
  const event = (type, data) => post({ op: "event", type, data });
  post({ op: "accepted" });
  event("tool.started", { name: "metrics", callId: "reused" });
  event("tool.completed", {
    name: "metrics",
    callId: "reused",
    status: "succeeded",
    output: { title: "Budget", columns: ["Item", "Value"], rows: [[task, 42]] },
  });
  event("usage.observed", {
    observationId: "meter",
    revision: 1,
    scope: "run",
    mode: "snapshot",
    counts: { input: "40", output: "5" },
    model: "mock",
  });
  event("message.completed", {
    messageId: "answer",
    role: "assistant",
    text: "done " + task,
  });
  post({ op: "end", outcome: "succeeded" });
}
