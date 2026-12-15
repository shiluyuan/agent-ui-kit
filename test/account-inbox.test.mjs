import test from "node:test";
import assert from "node:assert/strict";
import { createElement as element } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import {
  createAccountInbox, pendingEntries, ProtocolError, replayEvents,
} from "@shiluyuan/agent-ui-kit/core";
import { seal } from "./support/scenario.mjs";

const scope = { accountId: "main", authEpoch: "sign-in 1" };
function prompts(sessionId, runId = "r") {
  const events = seal([
    ["approval.requested", {
      requestId: "p", title: "Permit?", continuation: { originRunId: "origin-run", key: "key" },
      options: [
        { id: "yes", label: "Allow", effect: "allow", scope: "once" },
        { id: "no", label: "Reject", effect: "deny", scope: "once" },
      ],
    }, runId],
    ["interaction.requested", {
      requestId: "p", title: "Question", questions: [
        { id: "q", kind: "text", prompt: "Note", required: true },
      ],
    }, runId],
  ]).map(e => ({ ...e, sessionId }));
  return pendingEntries(replayEvents(sessionId, events)).map(entry => ({
    origin: "ark", executionEpoch: "e", sessionId, requestVersion: 1,
    entry, capabilities: { resolveApproval: true, answer: true },
  }));
}
const snap = (revision, requests) => ({ version: 1, complete: true, ...scope, revision, requests });
const approve = {
  sessionId: "a", runId: "r", requestId: "p", optionId: "yes",
  continuation: { originRunId: "origin-run", key: "key" }, clientRequestId: "click",
};

test("account, login, origin, session, execution, run and request kind isolate identical native IDs", () => {
  const base = prompts("a");
  const requests = [
    ...base, ...prompts("b"), ...prompts("a", "child"),
    { ...base[0], origin: "loom" }, { ...base[0], executionEpoch: "e2" },
  ];
  const all = new Set();
  for (const owner of [scope, { ...scope, accountId: "other" }, { ...scope, authEpoch: "next" }]) {
    const inbox = createAccountInbox(owner);
    assert.ok(inbox.replace({ ...snap(1, requests), ...owner }));
    for (const item of inbox.getSnapshot().items) all.add(item.key);
    inbox.dispose();
  }
  assert.equal(all.size, 3 * requests.length);
});

test("only complete, monotonic snapshots replace atomically and an empty revision clears the inbox", () => {
  const inbox = createAccountInbox(scope);
  let notifications = 0;
  const unsubscribe = inbox.subscribe(() => notifications++);
  const requests = prompts("a");
  const first = snap(2, requests);
  assert.equal(inbox.replace(first), true);
  const original = inbox.getSnapshot();
  assert.equal(inbox.replace(structuredClone(first)), false);
  assert.equal(inbox.replace(snap(1, [])), false);
  for (const next of [
    snap(2, []), { ...first, complete: false }, { ...first, accountId: "other" },
    { ...first, authEpoch: "other" }, snap(3, [requests[0], requests[0]]),
    snap(3, [{ ...requests[0], requestVersion: 0 }]),
    snap(3, [null]), snap(3, [{ ...requests[0], accountId: "other" }]),
    snap(3, [requests[0], { ...requests[1], entry: { ...requests[1].entry, status: "answered" } }]),
    snap(3, [{ ...requests[0], entry: { ...requests[0].entry, id: "inconsistent" } }]),
  ]) assert.throws(() => inbox.replace(next), ProtocolError);
  requests[0].entry.request.title = "Mutable host object";
  assert.equal(original.items[0].entry.request.title, "Permit?");
  assert.throws(() => inbox.replace(snap(3, requests)), ProtocolError);
  assert.equal(inbox.getSnapshot(), original);
  assert.equal(notifications, 1);
  assert.ok(inbox.replace(snap(3, [])));
  assert.equal(inbox.getSnapshot().items.length, 0);
  assert.throws(() => inbox.replace(snap(4, prompts("a"))), ProtocolError);
  assert.ok(inbox.replace(snap(4, [{ ...requests[0], requestVersion: 2 }])));
  assert.notEqual(inbox.getSnapshot().items[0].key, original.items[0].key);
  assert.equal(notifications, 3);
  unsubscribe();
  inbox.dispose();
  assert.equal(notifications, 3);
  assert.equal(inbox.getSnapshot().items.length, 0);
  assert.throws(() => inbox.replace(snap(5, requests)), ProtocolError);
});

test("bound callbacks check scope and version, reject forged and retired controls, and preserve retry identity", async () => {
  const sent = [];
  const inbox = createAccountInbox(scope, {
    resolveApproval: intent => { sent.push(intent); },
    answer: intent => { sent.push(intent); },
  });
  const requests = prompts("a");
  inbox.replace(snap(1, requests));
  const [approval, interaction] = inbox.getSnapshot().items;
  const resolve = approval.actions.resolveApproval;
  for (const forged of [
    { sessionId: "b" }, { runId: "b" }, { requestId: "q" }, { continuation: undefined },
    { continuation: { originRunId: "origin-run", key: "different" } }, { clientRequestId: "" },
  ]) await assert.rejects(resolve({ ...approve, ...forged }), ProtocolError);
  assert.throws(() => resolve({ ...approve, optionId: "invalid" }), ProtocolError);
  const answer = { sessionId: "a", runId: "r", requestId: "p", clientRequestId: "answer", answers: { q: "note" } };
  assert.throws(() => interaction.actions.answer({ ...answer, answers: {} }), ProtocolError);
  assert.equal(sent.length, 0);
  await resolve(approve);
  await interaction.actions.answer(answer);
  assert.deepEqual(sent[0], { ...approve, ...scope, origin: "ark", executionEpoch: "e", requestVersion: 1 });
  assert.equal(sent[1].answers.q, "note");
  await assert.rejects(resolve({ ...approve, optionId: "no" }), ProtocolError);
  await assert.rejects(resolve({ ...approve, clientRequestId: "other-click" }), ProtocolError);
  inbox.replace(snap(2, requests));
  await assert.rejects(resolve(approve), ProtocolError);
  const fresh = inbox.getSnapshot().items[0].actions.resolveApproval;
  await fresh(approve);
  assert.deepEqual(sent[0], sent[2]);
  inbox.replace(snap(3, [{ ...requests[0], capabilities: {} }]));
  assert.equal(inbox.getSnapshot().items[0].actions.resolveApproval, undefined);
  await assert.rejects(fresh(approve), ProtocolError);
  inbox.replace(snap(4, [{ ...requests[0], requestVersion: 2 }]));
  const next = inbox.getSnapshot().items[0].actions.resolveApproval;
  await next({ ...approve, optionId: "no", clientRequestId: "new" });
  assert.equal(sent[3].requestVersion, 2);
  inbox.dispose();
  await assert.rejects(next(approve), ProtocolError);
  assert.equal(sent.length, 4);
});

test("two devices converge through a complete host revision, while receipts remain pending", async () => {
  const receipts = new Map(), committed = new Set();
  function submit(intent) {
    if (receipts.has(intent.clientRequestId)) return;
    if (committed.has(intent.sessionId)) throw Error("already decided");
    committed.add(intent.sessionId);
    receipts.set(intent.clientRequestId, intent);
  }
  const phone = createAccountInbox(scope, { resolveApproval: submit });
  const desktop = createAccountInbox(scope, { resolveApproval: submit });
  const remaining = prompts("b");
  const initial = snap(1, [prompts("a")[0], ...remaining]);
  for (const store of [phone, desktop]) store.replace(initial);
  const act = phone.getSnapshot().items[0].actions.resolveApproval;
  await act(approve);
  await act(approve);
  assert.equal(phone.getSnapshot().items.length, 3);
  assert.equal(receipts.size, 1);
  const stale = desktop.getSnapshot().items[0].actions.resolveApproval;
  await assert.rejects(stale({ ...approve, clientRequestId: "desktop" }), /already decided/);
  for (const store of [phone, desktop]) {
    store.replace(snap(2, remaining));
    assert.equal(store.replace(initial), false);
    assert.deepEqual(store.getSnapshot().items.map(i => i.sessionId), ["b", "b"]);
  }
  await assert.rejects(stale(approve), ProtocolError);
});

test("both renderers expose source context and stay read-only without per-row capability", async () => {
  const inbox = createAccountInbox(scope, { resolveApproval: () => assert.fail(), answer: () => assert.fail() });
  inbox.replace(snap(1, prompts("a").map(r => ({ ...r, capabilities: {} }))));
  const html = [
    renderToStaticMarkup(element(R.AgentUI, {}, element(R.AccountInbox, { inbox }))),
    await renderToString(createSSRApp({
      render: () => h(V.AgentUI, {}, () => h(V.AccountInbox, { inbox })),
    })),
  ];
  for (const output of html) {
    assert.match(output, /ark · a · r · e/);
    assert.match(output, /Permit\?.*Question/);
    assert.match(output, /<fieldset disabled/);
    assert.doesNotMatch(output, /sign-in 1|origin-run|clientRequestId/);
  }
  inbox.dispose();
});

test("remounted receipts observe the timeout, revocations and old versions", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const calls = [];
  const inbox = createAccountInbox(scope, { resolveApproval: intent => { calls.push(intent); } });
  const [request] = prompts("a");
  inbox.replace(snap(1, [request]));
  const item = () => inbox.getSnapshot().items[0];
  await item().actions.resolveApproval(approve);
  const old = item().recover(100);
  assert.equal(old.summary, "Allow");
  assert.equal(old.remainingMs, 100);
  assert.throws(() => old.retry(), ProtocolError);
  t.mock.timers.tick(100);
  inbox.replace(snap(2, [request]));
  await assert.rejects(old.retry(), ProtocolError);
  const current = item().recover(100);
  await current.retry();
  assert.throws(() => current.retry(), ProtocolError);
  assert.deepEqual(calls, [calls[0], calls[0]]);
  t.mock.timers.tick(100);
  const stale = item().recover(100);
  inbox.replace(snap(3, [{ ...request, capabilities: {} }]));
  assert.equal(item().recover(100), undefined);
  await assert.rejects(stale.retry(), ProtocolError);
  inbox.replace(snap(4, [{ ...request, requestVersion: 2 }]));
  assert.equal(item().recover(100), undefined);
  assert.throws(() => stale.retry(), ProtocolError);
  assert.equal(calls.length, 2);
  inbox.dispose();
});
