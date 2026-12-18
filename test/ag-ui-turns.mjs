// Optional cross-package test using the official client at the exact version in ag-ui-official.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import {
  createProvider,
  requestTool,
  question,
} from "../examples/solo/model.mjs";
const require = createRequire(resolve(process.argv[2], "package.json"));
const { HttpAgent } = require("@ag-ui/client");
const ajv = new (require("ajv/dist/2020"))({ strict: false });
require("ajv-formats")(ajv);
const schema = require("./spec/1.0/schema.json");
const valid = ajv.compile(schema),
  inputValid = ajv.getSchema(schema.$id + "#/$defs/RunAgentInput");
const { openAgentTurns } = await import(
  pathToFileURL(
    resolve(process.env.KERNEL_REPO, "bindings/host/agent-turns.mjs"),
  )
);
const db = openAgentTurns({
  filename: ":memory:",
  key: randomBytes(32),
  authorize: () => true,
  validate: () => true,
  validateState: () => true,
});
try {
  for (const kind of ["tool", "interrupt"]) {
    const scope = {
      threadId: "thread-" + kind,
      agentId: "bot",
      ownerId: "owner",
      provider: "local",
    };
    const requests = [],
      failures = [];
    const server = createServer(async (req, res) => {
      try {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const input = JSON.parse(raw);
        requests.push(input);
        assert.ok(
          inputValid(input),
          JSON.stringify(inputValid.errors)?.slice(0, 260),
        );
        const { runId, threadId } = input;
        assert.equal(threadId, scope.threadId);
        const start = {
            type: "RUN_STARTED",
            threadId,
            runId,
            protocolVersion: "1.0",
          },
          end = { type: "RUN_FINISHED", threadId, runId };
        const frames =
          requests.length === 1
            ? kind === "tool"
              ? (await createProvider({}).start(threadId, runId)).events
              : [
                  start,
                  {
                    ...end,
                    outcome: {
                      type: "interrupt",
                      interrupts: [
                        { id: "q", reason: "confirm", message: "OK?" },
                      ],
                    },
                  },
                ]
            : [
                start,
                {
                  type: "TEXT_MESSAGE_START",
                  messageId: "done",
                  role: "assistant",
                },
                {
                  type: "TEXT_MESSAGE_CONTENT",
                  messageId: "done",
                  delta: "42",
                },
                { type: "TEXT_MESSAGE_END", messageId: "done" },
                end,
              ];
        res.setHeader("content-type", "text/event-stream");
        for (const frame of frames) {
          assert.ok(valid(frame), JSON.stringify(valid.errors)?.slice(0, 360));
          res.write("data: " + JSON.stringify(frame) + "\n\n");
        }
        res.end();
      } catch (e) {
        failures.push(e);
        res.statusCode = 400;
        res.end();
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const agent = new HttpAgent({
        url: "http://127.0.0.1:" + server.address().port,
        threadId: scope.threadId,
      });
      const events = [];
      agent.subscribe({ onEvent: ({ event }) => events.push(event) });
      agent.setMessages([{ id: "question", role: "user", content: question }]);
      await agent.runAgent({ runId: "first", tools: [requestTool] });
      const r = events[0].runId;
      const view = db.record(scope, { events, messages: agent.messages });
      const terminal = projectAgUiRun(events, { requestRunId: r }).at(-1).data;
      assert.equal(terminal.status, kind === "tool" ? "succeeded" : "paused");
      const id = view.pending[0].id;
      db.answer(
        scope,
        r,
        kind === "tool"
          ? {
              kind,
              id,
              claim: db.claim(scope, r, id).claim,
              status: "resolved",
              content: "42",
            }
          : { kind, id, status: "resolved", payload: true },
      );
      const { input } = db.prepare(scope, r, "second", 0);
      assert.ok(
        inputValid(input),
        JSON.stringify(inputValid.errors)?.slice(0, 180),
      );
      agent.setMessages(input.messages);
      await agent.runAgent({
        runId: input.runId,
        tools: [requestTool],
        ...(input.resume ? { resume: input.resume } : {}),
      });
      assert.equal(requests.length, 2);
      if (kind === "tool") {
        assert.equal(requests[1].messages.at(-1).toolCallId, id);
        assert.equal(requests[1].messages.at(-1).content, "42");
      } else assert.deepEqual(requests[1].resume, input.resume);
      assert.equal(agent.messages.at(-1).content, "42");
      console.log("PASS SDK + Host + local HTTP/SSE two runs", kind);
    } catch (e) {
      throw failures[0] ?? e;
    } finally {
      server.close();
    }
  }
} finally {
  db.close();
}
