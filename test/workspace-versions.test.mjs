import { test } from "node:test";
import assert from "node:assert/strict";
import { createConversationWorkspace, createSubmission } from "@shiluyuan/agent-ui-kit/core";
import { fixture, scope, turn, windowPage, receipt } from "./support/session-fixture.mjs";
const latest = turn("A", { toolCount: 0, firstSequence: 5 });
const older = turn("prior", { toolCount: 0, firstSequence: 1, questionId: "qA", version: "3" });
const options = (overrides) => ({
  ...scope,
  host: fixture({
    readTurnWindow: async () => windowPage("A", { items: [latest] }),
    describeSession: async ({ sessionId }) => ({
      sessionId,
      version: 1,
      active: null,
      capabilities: {
        versions: true,
        regenerate: true,
        branch: true,
        send: true,
        steer: false,
        queue: true,
        share: false,
      },
    }),
    listAnswerVersions: async (p) =>
      p.before
        ? { items: [older], before: null }
        : { items: [latest], before: latest.firstSequence },
    ...overrides,
  }),
});
test("version pages remain separate from the current answer, selection and composer", async () => {
  const seen = [];
  const work = createConversationWorkspace(
    options({
      submitTurn: async (p) => {
        seen.push(p);
        return receipt(p);
      },
    }),
  );
  await work.select("A");
  work.edit({
    text: "private draft",
    modelId: "draft-only",
    skills: [{ skillId: "s", version: "1" }],
  });
  assert.ok(await work.versions("rA"));
  assert.ok(await work.versions("rA", true));
  assert.ok(work.selectVersion("rprior"));
  assert.equal(work.getSnapshot().window.items[0].answer, latest.answer);
  assert.equal(work.getSnapshot().versions.selected, "rprior");
  assert.equal(await work.revise("rA", "regenerate", "modified"), false);
  assert.ok(await work.revise("rA", "regenerate"));
  assert.equal(work.getSnapshot().draft.text, "private draft");
  assert.equal(seen[0].text, latest.question);
  assert.equal(seen[0].modelId, undefined);
  assert.equal(seen[0].skills, undefined);
  assert.equal(work.restore(), false);
  const previous = work.getSnapshot().navigation;
  assert.ok(await work.revise("rA", "branch", "edited"));
  assert.notEqual(seen[1].sessionId, "A");
  assert.equal(seen[1].revise.sourceSessionId, "A");
  assert.equal(seen[1].revise.version, "7");
  assert.equal(work.getSnapshot().draft.text, "");
  await work.select("A");
  assert.equal(await work.revise("rA", "branch", "late", previous), false);
  assert.equal(work.getSnapshot().draft.text, "private draft");
  work.dispose();
});
test("late versions cannot cross A→B→A, foreign and unsorted records never render", async () => {
  const pending = Promise.withResolvers();
  let output = pending.promise;
  const w = createConversationWorkspace(options({ listAnswerVersions: () => output }));
  await w.select("A");
  const reading = w.versions("rA");
  await w.select("B");
  await w.select("A");
  pending.resolve({ items: [latest], before: null });
  assert.equal(await reading, false);
  assert.equal(w.getSnapshot().versions, undefined);
  for (const row of [turn("other"), latest, { ...older, firstSequence: 6 }]) {
    output = Promise.resolve({ items: [latest, row], before: null });
    assert.equal(await w.versions("rA"), false);
    assert.deepEqual(w.getSnapshot().versions.items, []);
  }
  output = Promise.reject({ status: 403 });
  await w.versions("rA");
  assert.equal(w.getSnapshot().connection, "forbidden");
  assert.equal(w.getSnapshot().versions, undefined);
});
test("revision retries use the original receipt key while unrelated text survives", async () => {
  const calls = [];
  const sub = createSubmission({
    sessionId: "A",
    host: {
      getReceipt: async () => null,
      submitTurn: async (p) => {
        calls.push(p);
        if (calls.length === 1) throw Error("offline");
        return receipt(p);
      },
    },
  });
  assert.equal(
    await sub.revise(
      { kind: "regenerate", sourceSessionId: "A", questionId: "q", runId: "r", version: "1" },
      "again",
    ),
    false,
  );
  sub.edit({ text: "next" });
  assert.equal(await sub.send(), false);
  await sub.check();
  assert.ok(await sub.retry());
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(sub.getSnapshot().draft.text, "next");
  sub.dispose();
});
test("memory edits require a reviewed revision; a conflict or a switch discards the private snapshot", async () => {
  const writes = [],
    saved = [];
  let version = 3;
  const w = createConversationWorkspace({
    ...options({
      listMemories: async () => ({
        revision: version,
        items: [{ id: "x", content: "private" }],
      }),
      changeMemory: async (p) => {
        writes.push(p);
        if (p.revision !== version) throw { status: 409 };
        return { revision: ++version, items: [] };
      },
    }),
    memory: true,
    saveLocal: (_, s) => saved.push(s),
  });
  await w.select("A");
  assert.ok(await w.openMemories());
  const forget = { action: "forget", key: "x" };
  assert.equal(await w.changeMemory(forget, 2), false);
  assert.equal(writes.length, 0);
  version++;
  assert.equal(await w.changeMemory(forget, 3), false);
  assert.equal(w.getSnapshot().memory.snapshot, undefined);
  assert.ok(await w.openMemories());
  assert.ok(await w.changeMemory(forget, 4));
  w.edit({ text: "x", useMemory: false });
  await w.select("B");
  assert.equal(w.getSnapshot().memory, undefined);
  assert.doesNotMatch(JSON.stringify(saved), /private/);
  w.dispose();
});

test("an older answer can only be branched while that version is selected", async () => {
  const seen = [];
  const work = createConversationWorkspace(
    options({
      submitTurn: async (p) => {
        seen.push(p);
        return receipt(p);
      },
    }),
  );
  await work.select("A");
  await work.versions("rA");
  await work.versions("rA", true);
  assert.equal(await work.revise("rprior", "branch", "edited"), false);
  assert.ok(work.selectVersion("rprior"));
  assert.equal(await work.revise("rprior", "regenerate"), false);
  assert.ok(await work.revise("rprior", "branch", "edited"));
  assert.equal(seen[0].revise.runId, "rprior");
  assert.equal(seen[0].revise.version, older.version);
  assert.equal(work.getSnapshot().versions, undefined);
  work.dispose();
});

test("restoring a message preserves memory opt-out from either draft without rewriting receipts", async () => {
  for (const queued of [false, true]) {
    for (const skipOriginal of [false, true]) {
      const submitted = [];
      const host = {
        submitTurn: async (input) => {
          submitted.push(input);
          return receipt(
            input,
            submitted.length > 1 ? "accepted" : queued ? "queued" : "rejected",
          );
        },
        getReceipt: async (input) => receipt(input, "expired"),
      };
      const editor = createSubmission({ sessionId: "A", host });
      editor.edit({ text: "original", ...(skipOriginal ? { useMemory: false } : {}) });
      await editor.send(queued ? "queue" : "send");
      if (queued) await editor.reconcileQueue();
      editor.edit({ text: "", useMemory: skipOriginal ? undefined : false });
      const key = submitted[0].clientRequestId;
      assert.ok(queued ? editor.restoreQueued(key) : editor.restore());
      assert.equal(editor.getSnapshot().draft.useMemory, false);
      assert.ok(await editor.send());
      assert.equal(submitted[1].text, "original");
      assert.equal(submitted[1].useMemory, false);
      assert.notEqual(submitted[1].clientRequestId, key);
      assert.equal(submitted[0].useMemory, skipOriginal ? false : undefined);
      editor.dispose();
    }
  }
});
