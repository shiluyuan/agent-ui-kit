import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createConversationWorkspace,
  createSubmission,
  createSessionDirectory,
  createTurnWindow,
  createWorkspaceHttpClient,
} from "@shiluyuan/agent-ui-kit/core";
import { fixture, scope, windowPage, row, prompt, turn, receipt } from "./support/session-fixture.mjs";
const wait = () => Promise.withResolvers();
const tick = () => new Promise((done) => setImmediate(done));

test("100 A-B-A switches reject late windows and uploads, keep account and workspace drafts isolated", async () => {
  const views = ["a", "b"].flatMap((accountId) =>
    ["work", "other"].map((workspaceId) =>
      createConversationWorkspace({ ...scope, accountId, workspaceId, host: fixture() }),
    ),
  );
  for (const [i, w] of views.entries()) {
    await w.select("A");
    w.edit({ text: "draft" + i });
  }
  const slow = wait();
  let old = false;
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      readTurnWindow: async ({ sessionId }) => (old ? slow.promise : windowPage(sessionId)),
    }),
  });
  for (let i = 0; i < 100; i++) {
    old = true;
    const reading = w.select("A");
    w.edit({ text: String(i) });
    const late = w.captureEdit();
    old = false;
    await w.select("B");
    assert.equal(w.getSnapshot().window.items[0].question, "问题 B");
    await w.select("A");
    assert.equal(late({ text: "overwritten" }), false);
    assert.equal(await reading, false);
    assert.equal(w.getSnapshot().draft.text, String(i));
  }
  slow.resolve(windowPage("stale"));
  await tick();
  assert.equal(w.getSnapshot().window.items[0].answer, "回答 A");
  assert.deepEqual(
    views.map((v) => v.getSnapshot().draft.text),
    ["draft0", "draft1", "draft2", "draft3"],
  );
  [...views, w].forEach((v) => v.dispose());
});

test("freeze file and config versions, delayed acceptance cannot clear newer text even after A-B-A", async () => {
  const accepted = wait(),
    sends = [];
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      submitTurn: async (input) => {
        sends.push(input);
        return accepted.promise;
      },
    }),
  });
  await w.newSession("one");
  const file = { resourceId: "sheet", version: "7", selectionId: "row1" };
  w.edit({
    text: "prior",
    references: [file],
    expectedConfigRevision: "c1",
    required: ["pinnedConfig"],
  });
  const sending = w.send();
  assert.equal(await w.send(), false);
  file.version = "8";
  await w.select("B");
  w.edit({ text: "B" });
  await w.select("one");
  w.edit({ text: "later" });
  w.edit({ text: "prior" });
  accepted.resolve(receipt(sends[0]));
  assert.equal(await sending, true);
  assert.equal(w.getSnapshot().draft.text, "prior");
  assert.equal(sends.length, 1);
  assert.equal(sends[0].references[0].version, "7");
  assert.throws(() => {
    sends[0].references[0].version = "9";
  });
  await w.select("B");
  assert.equal(w.getSnapshot().draft.text, "B");
  assert.equal(w.getSnapshot().submission, undefined);
  w.dispose();
});

test("timeout across reload only reads a matching receipt and never reposts", async () => {
  let submitted,
    writes = 0,
    reads = 0;
  const host = fixture({
    submitTurn: async (input) => {
      submitted = input;
      writes++;
      return new Promise(() => {});
    },
    getReceipt: async (key) => {
      reads++;
      return receipt(key);
    },
  });
  const first = createSubmission({ sessionId: "A", host, timeoutMs: 10 });
  first.edit({ text: "submit" });
  await first.send();
  assert.equal(first.getSnapshot().submission.state, "unconfirmed");
  const initial = first.getSnapshot();
  first.dispose();
  const next = createSubmission({ sessionId: "A", host, initial });
  assert.equal(await next.retry(), false);
  assert.equal(await next.check(), true);
  assert.equal(next.getSnapshot().draft.text, "");
  assert.equal(next.getSnapshot().submission.receipt.clientRequestId, submitted.clientRequestId);
  assert.deepEqual([reads, writes], [1, 1]);
  next.dispose();
});

test("ambiguous write checks first, confirmed missing allows only exact original retry", async () => {
  const sent = [];
  const host = fixture({
    submitTurn: async (input) => {
      sent.push(input);
      if (sent.length === 1) throw Error("offline");
      return receipt(input);
    },
    getReceipt: async () => null,
  });
  const s = createSubmission({ sessionId: "A", host });
  s.edit({ text: "original" });
  await s.send();
  s.edit({ text: "second" });
  assert.equal(await s.retry(), false);
  await s.check();
  assert.equal(await s.retry(), true);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(s.getSnapshot().draft.text, "second");
  s.dispose();
});

test("server refusal and mismatched receipt never settle other requests", async () => {
  let allowed = false;
  const editor = createSubmission({
    sessionId: "A",
    host: fixture({
      submitTurn: async (input) => {
        if (!allowed) throw { status: 409, code: "BUSY" };
        return receipt({ ...input, sessionId: "B" });
      },
    }),
  });
  editor.edit({ text: "keep" });
  await editor.send();
  assert.equal(editor.getSnapshot().submission.state, "rejected");
  editor.edit({ text: "other" });
  assert.equal(editor.restore(), true);
  allowed = true;
  await editor.send();
  assert.equal(editor.getSnapshot().submission.state, "unconfirmed");
  assert.equal(editor.getSnapshot().draft.text, "keep");
  editor.dispose();
});

test("directory revision replacement, removal, stale pagination and conditional edits", async () => {
  const edits = [];
  let revision = 1;
  const d = createSessionDirectory({
    host: fixture({
      listSessions: async ({ cursor }) => {
        if (cursor === "old") throw { status: 409, code: "BAD_CURSOR" };
        const items = [row(cursor ? "B" : revision === 1 ? "A" : "C", { revision })];
        return {
          items,
          groups: [],
          revision,
          nextCursor: cursor ? null : revision === 1 ? "old" : "new",
        };
      },
      readDirectoryChanges: async () => ({
        items: [row("C", { revision: 2 })],
        removed: ["A"],
        groups: [],
        revision: 2,
      }),
      updateSessionView: async (input) => edits.push(input),
    }),
  });
  await d.refresh();
  revision = 2;
  await d.sync();
  assert.deepEqual(
    d.getSnapshot().sessions.map((s) => s.sessionId),
    ["C"],
  );
  await d.more();
  assert.deepEqual(
    d.getSnapshot().sessions.map((s) => s.sessionId),
    ["C", "B"],
  );
  await d.updateSession("C", { starred: true });
  assert.deepEqual(edits, [{ sessionId: "C", revision: 2, starred: true }]);
  d.dispose();
});

test("bounded 10-turn access and anchored paging at question 47, details start only on demand", async () => {
  const reads = [],
    details = wait();
  const host = fixture({
    readTurnWindow: async (input) => {
      reads.push(input);
      const first = Number(input.before ?? input.after ?? input.questionId?.slice(1) ?? 91);
      return windowPage("A", {
        items: Array.from({ length: input.limit }, (_, n) => turn(first + n)),
        before: String(first - 10),
        after: first === 91 ? null : String(first + 10),
        through: 10400,
      });
    },
    readRunDetails: async () => details.promise,
  });
  const w = createTurnWindow({ sessionId: "A", host });
  await w.jump();
  assert.equal(w.getSnapshot().window.items.length, 10);
  assert.equal(w.getSnapshot().window.items.at(-1).questionId, "q100");
  await w.jump("q47");
  await w.page("older");
  assert.equal(w.getSnapshot().window.items.at(-1).questionId, "q46");
  await w.page("newer");
  const detail = w.details("r47");
  w.collapse();
  details.resolve({ events: [], nextCursor: null, through: 10400 });
  await detail;
  assert.equal(w.getSnapshot().detail, undefined);
  await w.sync(10401);
  assert.equal(w.getSnapshot().newer, true);
  assert.equal(w.getSnapshot().window.items[0].questionId, "q47");
  assert.equal(reads.length, 4);
  assert.ok(reads.every((r) => r.limit === 10));
  w.dispose();
});

test("inbox separately loads hidden sessions and retires decisions on reconnect", async () => {
  let pending = [prompt("not-open")],
    writes = 0;
  const host = fixture({
    pendingRequests: async () => pending,
    submitControl: async (body) => {
      writes++;
      return receipt(body, "submitted");
    },
    getReceipt: async (key) => receipt(key),
  });
  const w = createConversationWorkspace({ ...scope, host });
  await w.refresh();
  await w.select("A");
  const item = w.inbox.getSnapshot().items[0];
  assert.equal(item.requestVersion, 47);
  const command = {
    sessionId: "not-open",
    runId: "run",
    requestId: "p",
    optionId: "ok",
    clientRequestId: "first",
  };
  await item.actions.resolveApproval(command);
  pending = [];
  await w.sync();
  assert.equal(w.inbox.getSnapshot().items.length, 0);
  assert.equal(w.getSnapshot().sessionId, "A");
  await assert.rejects(item.actions.resolveApproval(command));
  assert.equal(writes, 1);
  w.dispose();
});

test("access revocation closes outstanding jobs, old controls and every visible private field", async () => {
  let revoked = false;
  const delayed = wait();
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      submitTurn: async () => delayed.promise,
      pendingRequests: async () => [prompt()],
      listSessions: async () => {
        if (revoked) throw { status: 403 };
        return fixture().listSessions();
      },
    }),
  });
  await w.refresh();
  await w.select("A");
  const item = w.inbox.getSnapshot().items[0];
  w.edit({ text: "secret data" });
  const pending = w.send();
  revoked = true;
  await w.refresh();
  delayed.resolve(receipt({ sessionId: "A", clientRequestId: "stale" }));
  await pending;
  assert.equal(w.getSnapshot().connection, "forbidden");
  assert.equal(w.getSnapshot().window, undefined);
  assert.equal(w.inbox.getSnapshot().items.length, 0);
  assert.ok(!JSON.stringify(w.getSnapshot()).includes("secret data"));
  await assert.rejects(
    item.actions.resolveApproval({
      sessionId: "A",
      runId: "run",
      requestId: "p",
      optionId: "ok",
      clientRequestId: "expired",
    }),
  );
  assert.equal(await w.select("A"), false);
});

test("authoritative steering response is separate from queue confirmation and cancellation", async () => {
  let allow = true;
  const commands = [];
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      describeSession: async () => ({
        version: 1,
        active: { runId: "run" },
        capabilities: { steer: allow, share: false, queue: allow },
        expectedTurnId: "native",
      }),
      submitControl: async (input) => {
        commands.push(input);
        return receipt(input, "submitted");
      },
      getReceipt: async (key) => receipt(key),
      submitTurn: async (input) => {
        commands.push(input);
        return receipt(input, "queued");
      },
    }),
  });
  await w.select("A");
  w.edit({ text: "next" });
  w.editSteering("current");
  assert.equal(await w.steer(), true);
  assert.equal(commands[0].expectedTurnId, "native");
  assert.equal(commands[0].type, "steer");
  await w.sync();
  assert.equal(w.getSnapshot().steering, "");
  assert.equal(w.getSnapshot().draft.text, "next");
  assert.equal(await w.queue(), true);
  assert.equal(w.getSnapshot().submission.state, "queued");
  assert.equal(commands[1].mode, "queue");
  await w.control({ type: "cancel", runId: "run" });
  assert.equal(commands[2].type, "cancel");
  allow = false;
  await tick();
  await w.refresh();
  assert.equal(await w.steer(), false);
  assert.equal(await w.queue(), false);
  assert.equal(commands.length, 3);
  w.dispose();
});

test("preview refuses extra files/version drift, shares only reviewed snapshot and revokes", async () => {
  let extra = true;
  const received = [];
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      previewAnswerShare: async (input) => ({
        ...input,
        text: "已选择的回答",
        files: extra ? [{ resourceId: "unexpected", version: "1" }] : input.files,
      }),
      createAnswerShare: async (input) => {
        received.push(input);
        return fixture().createAnswerShare(input);
      },
    }),
  });
  await w.select("A");
  const selection = { runId: "rA", messageId: "mA", version: "7", files: [] };
  const target = { recipientId: "recipient", expiresAt: Date.now() + 60000 };
  assert.equal(await w.previewShare(selection), false);
  assert.equal(await w.share(target), false);
  extra = false;
  selection.files.push({ resourceId: "doc", version: "7" });
  await w.previewShare(selection);
  selection.files[0].version = "8";
  assert.equal(await w.share(target), true);
  assert.equal(received[0].files[0].version, "7");
  assert.equal(w.getSnapshot().sharing.shareId, "share-1");
  await w.revokeShare();
  assert.deepEqual(w.getSnapshot().sharing.state, "revoked");
  assert.equal(w.getSnapshot().sharing.preview, undefined);
  w.dispose();
});

test("HTTP transport uses explicit methods, no automatic retry, and preserves access failures", async () => {
  const requests = [];
  const host = createWorkspaceHttpClient("/workspace/", async (url, init) => {
    requests.push({ url, ...init });
    return Response.json({ error: "DENIED" }, { status: 403 });
  });
  await assert.rejects(host.listSessions({}, new AbortController().signal), {
    status: 403,
    code: "DENIED",
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/workspace/listSessions");
  assert.equal(requests[0].cache, "no-store");
  assert.equal(requests[0].body, "{}");
});

test("queued sends survive reload, reconcile independently and rejected entries never replace a newer draft", async () => {
  const requests = [];
  const host = fixture({
    submitTurn: async (body) => {
      requests.push(body);
      return receipt(body, "queued");
    },
    getReceipt: async (key) =>
      receipt(key, key.clientRequestId === requests[0].clientRequestId ? "accepted" : "rejected"),
  });
  const editor = createSubmission({ host, sessionId: "A" });
  editor.edit({ text: "queued 1" });
  await editor.send("queue");
  editor.edit({ text: "queued 2" });
  await editor.send("queue");
  editor.edit({ text: "not sent" });
  const initial = editor.getSnapshot();
  editor.dispose();
  const second = createSubmission({ host, sessionId: "A", initial });
  await second.reconcileQueue();
  const state = second.getSnapshot();
  assert.equal(state.queued.length, 1);
  assert.equal(state.queued[0].state, "rejected");
  assert.equal(state.draft.text, "not sent");
  assert.equal(second.restoreQueued(requests[1].clientRequestId), true);
  assert.equal(second.getSnapshot().draft.text, "queued 2");
  assert.equal(requests.length, 2);
  second.dispose();
});

test("completed runtime without final delivery stays unshareable until an authoritative recheck", async () => {
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      readTurnWindow: async () => windowPage("A", { items: [turn("A", { delivery: "partial" })] }),
      delivery: async ({ runId }) => ({
        runId,
        delivery: "complete",
        tasks: [],
        canResume: false,
        unconfirmedTools: false,
      }),
    }),
  });
  await w.select("A");
  const selection = { runId: "rA", messageId: "mA", version: "7", files: [] };
  assert.equal(await w.previewShare(selection), false);
  await w.delivery("rA");
  assert.equal(await w.previewShare(selection), true);
  await w.select("B");
  assert.equal(w.getSnapshot().sharing.state, "closed");
  assert.equal(w.getSnapshot().delivery, undefined);
  w.dispose();
});

test("selected question survives an expired cursor and failed details leave its text visible", async () => {
  const w = createTurnWindow({
    sessionId: "A",
    host: fixture({
      readTurnWindow: async (input) => {
        if (input.before) throw { code: "BAD_CURSOR" };
        return windowPage(input.questionId?.slice(1) ?? "A", { before: "older" });
      },
      readRunDetails: async () => {
        throw Error("offline");
      },
    }),
  });
  await w.jump("q17");
  assert.equal(await w.page("older"), true);
  assert.equal(w.getSnapshot().window.items[0].questionId, "q17");
  assert.equal(await w.details("r17"), false);
  assert.equal(w.getSnapshot().window.items[0].answer, "回答 17");
  assert.ok(w.getSnapshot().detail.error);
  w.dispose();
});

test("control reload reconciles an approval using only opaque identifiers, never a second choice", async () => {
  let saved = [],
    decisions = 0,
    reads = 0;
  const slow = wait();
  const options = {
    ...scope,
    saveControls: (rows) => {
      saved = rows;
    },
    readControls: () => saved,
    host: fixture({
      submitControl: async () => {
        decisions++;
        return slow.promise;
      },
      getReceipt: async (key) => {
        reads++;
        return receipt(key);
      },
    }),
  };
  const first = createConversationWorkspace(options);
  const result = first.control({
    sessionId: "A",
    runId: "run",
    type: "approve",
    requestId: "approval",
    optionId: "private-choice",
    clientRequestId: "click",
  });
  assert.equal(saved.length, 1);
  assert.equal(JSON.stringify(saved).includes("private-choice"), false);
  first.dispose();
  await result;
  const next = createConversationWorkspace(options);
  await next.refresh();
  assert.equal(next.getSnapshot().controls[0].state, "accepted");
  assert.equal(decisions, 1);
  assert.equal(reads, 1);
  assert.deepEqual(saved, []);
  next.dispose();
});

test("unsent sessions remain reachable after selecting saved sessions", async () => {
  const w = createConversationWorkspace({ ...scope, host: fixture() });
  await w.newSession("local");
  w.edit({ text: "initial draft" });
  await w.select("A");
  assert.deepEqual(w.getSnapshot().drafts, ["local"]);
  await w.select("local");
  assert.equal(w.getSnapshot().draft.text, "initial draft");
  assert.equal(w.getSnapshot().window, undefined);
  w.dispose();
});

test("file preview only reads a listed version on demand, rejects mismatches and caps retained text", async () => {
  const file = { resourceId: "report", version: "7" };
  let reads = 0;
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      readTurnWindow: async () => windowPage("A", { items: [turn("A", { files: [file] })] }),
      readResult: async (input) => {
        reads++;
        return { ...input, version: reads === 1 ? "8" : "7", content: "x".repeat(2 * 1024 * 1024) };
      },
    }),
  });
  await w.select("A");
  assert.equal(await w.readResult("rA", { ...file, version: "8" }), false);
  assert.equal(reads, 0);
  assert.equal(await w.readResult("rA", file), false);
  assert.ok(w.getSnapshot().result.error);
  assert.equal(await w.readResult("rA", file), true);
  assert.equal(w.getSnapshot().result.text.length, 16384);
  assert.equal(w.getSnapshot().result.truncated, true);
  await w.select("B");
  assert.equal(w.getSnapshot().result, undefined);
  w.dispose();
});

test("resume is opt-in per session and delivery, never attaches, clears, or restores over the current draft", async () => {
  const calls = [];
  let enabled = false;
  let uncertain = true;
  const w = createConversationWorkspace({
    ...scope,
    host: fixture({
      describeSession: async () => ({
        version: 1,
        active: null,
        capabilities: { steer: false, queue: false, share: true, resume: enabled },
      }),
      delivery: async ({ runId }) => ({
        runId,
        delivery: "partial",
        tasks: [],
        unconfirmedTools: uncertain,
        canResume: true,
      }),
      submitTurn: async (input) => {
        calls.push(input);
        throw Error("lost");
      },
      getReceipt: async (input) => receipt(input),
    }),
  });
  await w.select("A");
  w.edit({ text: "my next question", references: [{ resourceId: "private", version: "5" }] });
  assert.throws(() => w.edit({ resumeRunId: " " }));
  assert.equal(await w.resume("rA"), false);
  await w.delivery("rA");
  assert.equal(await w.resume("rA"), false);
  enabled = true;
  await w.refresh();
  assert.equal(await w.resume("rA"), false);
  uncertain = false;
  await w.delivery("rA");
  assert.equal(calls.length, 0);
  const op = w.resume("rA");
  assert.equal(await w.resume("rA"), false);
  await op;
  assert.equal(w.getSnapshot().submission.state, "unconfirmed");
  assert.equal(calls[0].text, "继续未完成的回答");
  assert.equal(calls[0].resumeRunId, "rA");
  assert.equal(calls[0].references, undefined);
  await w.check();
  assert.equal(w.getSnapshot().draft.text, "my next question");
  assert.equal(w.getSnapshot().draft.references[0].version, "5");
  assert.equal(w.restore(), false);
  assert.equal(await w.resume("rA"), false);
  assert.equal(calls.length, 1);
  w.dispose();
});
