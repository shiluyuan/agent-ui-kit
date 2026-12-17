import test from "node:test";
import assert from "node:assert/strict";
import { partitionReplies, replyDraft } from "@shiluyuan/agent-ui-kit/core";
import {
  snapshotReader,
  requestFor,
  failureNote,
} from "../examples/starter/transport.js";

test("pending, streaming and stored replies retain the correct request metadata", () => {
  const entries = ["saved", "live", "next", "away"].map((id) => ({
    conversationId: id === "away" ? "elsewhere" : "here",
    messageId: "input-" + id,
    resultId: id,
    sender: "same",
  }));
  const { waiting, starts, details } = partitionReplies(
    "here",
    entries,
    [
      { id: "saved", createdAt: "1" },
      { id: "input-live", createdAt: "2" },
      { id: "input-next", createdAt: "3" },
    ],
    ["live"],
    (p) => p.resultId,
  );
  assert.equal(details.get("live"), entries[1]);
  assert.equal(starts.get("live"), "2");
  assert.deepEqual(waiting, [{ ...entries[2], acceptedAt: "3" }]);
  assert.equal(entries[2].acceptedAt, undefined);
});

test("drafts quote complete Unicode and retries preserve the input verbatim", () => {
  const ending = "🐳" + "a".repeat(497) + "\nb";
  const draft = replyDraft("continue", "", "prefix" + ending);
  assert(draft.isWellFormed());
  assert.ok(draft.endsWith("\n> " + "a".repeat(497) + "\n> b"));
  assert.doesNotMatch(draft, /prefix/);
  assert.throws(() => replyDraft("continue", "", " "));
  assert.equal(replyDraft("retry", " exact ", "answer"), " exact ");
});

test("a stale read cannot erase newer state and cancellation prevents polling", async (t) => {
  const first = Promise.withResolvers();
  const seen = [];
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ busy: true }),
  );
  mock.mock.mockImplementationOnce(() => first.promise);
  const reader = snapshotReader((state) => seen.push(state), assert.fail);
  t.after(reader.cancel);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const old = reader.read();
  await reader.read();
  first.resolve(Response.json({ old: true }));
  await old;
  reader.cancel();
  t.mock.timers.tick(2000);
  assert.deepEqual(seen, [{ busy: true }]);
  assert.equal(mock.mock.calls.length, 2);
});

test("connection recovery only polls the snapshot and never resubmits the prompt", async (t) => {
  const restored = Promise.withResolvers();
  let offline = 0;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ busy: false }),
  );
  mock.mock.mockImplementationOnce(
    async () => new Response(null, { status: 503 }),
  );
  const reader = snapshotReader(
    (state, recovered) => restored.resolve(recovered),
    () => offline++,
  );
  t.after(reader.cancel);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await reader.read();
  t.mock.timers.tick(400);
  assert.equal(await restored.promise, true);
  assert.equal(offline, 1);
  assert.deepEqual(
    mock.mock.calls.map((c) => c.arguments[0]),
    ["/state", "/state"],
  );
});

test("request identity is scoped, private state stays local and the retry window is visible", () => {
  const task = {};
  const view = { sessionId: "here", revision: 3, memories: ["private"] };
  assert.deepEqual(requestFor(view, "go", task), {
    sessionId: "here",
    revision: 3,
    input: "go",
    request: task.request,
  });
  assert.ok(task.request);
  assert.match(failureNote("RATE_LIMIT", Date.now() + 100000), /后可重试/);
  assert.doesNotMatch(failureNote("AUTH", 0), /后可重试/);
});
