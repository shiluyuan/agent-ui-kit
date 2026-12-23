import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  createFollowupQueue, followupBatchBlock, planFollowupCommand,
} from "@shiluyuan/agent-ui-kit/core";
import { FollowupQueue as ReactQueue } from "@shiluyuan/agent-ui-kit/react";
import { FollowupQueue as VueQueue } from "@shiluyuan/agent-ui-kit/vue";

const source = () => ({
  sessionId: "s", queueId: "q", revision: 1, paused: false, complete: true,
  items: ["a", "b", "c"].map((id) => ({
    id, text: "Draft " + id, workspaceRef: "w", model: "model",
    attachmentScope: "private-grant", batchKey: "private-policy",
    attachments: [{ resourceId: "private-ref", label: "<Note>" }],
  })),
});
const command = (intent) => ({
  sessionId: "s", queueId: "q", clientRequestId: "op", expectedRevision: 1, ...intent,
});
const send = { type: "send", itemIds: ["a"] };
const batch = { type: "send", itemIds: ["a", "b", "c"] };
const applied = (key, snapshot) => ({ ...key, status: "applied", snapshot });
const next = (snapshot, action) => planFollowupCommand(snapshot, command(action));

test("queue plans are immutable, ordered and bound to the entire queue revision", () => {
  const snapshot = source();
  const moved = next(snapshot, { type: "move", itemId: "c", toIndex: 0 });
  assert.deepEqual(moved.snapshot.items.map((row) => row.id), ["c", "a", "b"]);
  assert.deepEqual(snapshot, source());
  const stale = next(moved.snapshot, batch);
  assert.equal(stale.status, "conflict");
  assert.equal(stale.snapshot.revision, 2);
  assert.equal(stale.sending, undefined);
  const plan = next(snapshot, batch);
  assert.deepEqual(plan.snapshot.items, []);
  assert.deepEqual(plan.sending.map((item) => item.id), batch.itemIds);
  assert.equal(next(snapshot, send).sending.length, 1);
  assert.throws(() => planFollowupCommand(snapshot, command({ ...send, sessionId: "other" })));
  assert.throws(() => createFollowupQueue({ ...snapshot, items: [snapshot.items[0], snapshot.items[0]] }));
  assert.throws(() => { plan.sending[0].attachments[0].label = "mutate"; });
  for (const intent of [
    { type: "unknown" }, { type: "move", itemId: "a", toIndex: NaN },
    { type: "send", itemIds: ["b", "a", "c"] }, { type: "send", itemIds: ["a", "a"] },
    { type: "send", itemIds: ["a", "b"] }, { type: "withdraw", itemId: "foreign" },
  ]) assert.equal(next(snapshot, intent).status, "blocked");
});

test("incompatible grants, routing, partial snapshots and locked rows prevent a batch", () => {
  for (const [changes, reason] of [
    [{ workspaceRef: "other" }, "workspace"], [{ model: "other" }, "model"],
    [{ attachmentScope: "new" }, "attachments"], [{ batchKey: "different" }, "policy"],
    [{ batchKey: undefined }, "policy"], [{ text: " ", attachments: [] }, "empty"],
    ...["editing", "incomplete", "blocked", "dispatching", "unconfirmed"].map((availability) =>
      [{ availability }, availability]),
  ]) {
    const snapshot = source();
    Object.assign(snapshot.items[1], changes);
    assert.equal(followupBatchBlock(snapshot), reason);
    assert.equal(next(snapshot, batch).reason, reason);
  }
  for (const changes of [{ paused: true }, { complete: false }])
    for (const intent of [send, batch])
      assert.equal(next({ ...source(), ...changes }, intent).status, "blocked");
});

test("two devices race a single revision, stale edits never overwrite committed text", async () => {
  let latest = source();
  const submit = (op) => {
    const plan = planFollowupCommand(latest, op);
    latest = plan.snapshot;
    return { ...op, status: plan.status === "ready" ? "applied" : "conflict", snapshot: latest };
  };
  const phone = createFollowupQueue(latest, { submit });
  const desktop = createFollowupQueue(latest, { submit });
  assert.ok(desktop.edit("a", 1));
  desktop.changeDraft("old version");
  assert.ok(phone.dispatch({ type: "edit", itemId: "a", text: "phone" }, 1));
  assert.ok(desktop.dispatch({ type: "edit", itemId: "a", text: "old version" }, 1));
  await sleep(0);
  assert.equal(desktop.getSnapshot().status, "conflict");
  assert.equal(desktop.getSnapshot().snapshot.items[0].text, "phone");
  assert.equal(desktop.getSnapshot().draft.text, "old version");
  assert.equal(desktop.dispatch({ type: "edit", itemId: "a", text: "old version" }, 2), false);
  assert.equal(desktop.replace(source()), false);
  assert.throws(() => desktop.replace({ ...source(), sessionId: "other" }));
  assert.throws(() => desktop.replace({ ...source(), revision: 2 }));
  desktop.cancelEdit();
  assert.equal(desktop.dispatch(send, 1), false);
  assert.equal(latest.revision, 2);
});

test("lost receipts survive refresh and can only be checked by the scoped operation key", async () => {
  const calls = [];
  const submit = (op) => { calls.push(op); throw new Error("offline"); };
  const queue = createFollowupQueue(source(), { submit });
  assert.ok(queue.dispatch(send, 1));
  assert.equal(queue.getSnapshot().status, "unconfirmed");
  const pending = JSON.parse(JSON.stringify(queue.getSnapshot().pending));
  queue.dispose();
  const checks = [];
  const restored = createFollowupQueue(source(), { submit, unconfirmed: pending, check(key) {
    checks.push(key);
    return applied(key, next(source(), send).snapshot);
  } });
  assert.equal(restored.dispatch(batch, 1), false);
  for (const foreign of [{ queueId: "other" }, { sessionId: "other" }, { clientRequestId: "other" }])
    assert.equal(restored.settle(applied({ ...pending, ...foreign }, next(source(), send).snapshot)), false);
  assert.equal(restored.settle(applied(pending, source())), false);
  assert.equal(restored.settle(applied(pending, { ...source(), revision: 2 })), false);
  assert.ok(restored.check());
  assert.equal(restored.check(), false);
  await sleep(0);
  assert.equal(restored.getSnapshot().status, "idle");
  assert.equal(restored.dispatch(send, 2), false);
  assert.deepEqual(checks, [{ sessionId: "s", queueId: "q", clientRequestId: calls[0].clientRequestId }]);
  assert.equal(calls.length, 1);
});

test("timeout and newer snapshots never repeat delivery or roll back on a late receipt", async () => {
  let resolve;
  const queue = createFollowupQueue(source(), {
    receiptTimeoutMs: 5, submit: () => new Promise((done) => { resolve = done; }),
  });
  assert.ok(queue.dispatch(send, 1));
  assert.equal(queue.getSnapshot().status, "pending");
  assert.equal(queue.dispatch(send, 1), false);
  const key = queue.getSnapshot().pending;
  const updated = next(source(), send).snapshot;
  queue.replace({ ...updated, paused: true, revision: 3 });
  await sleep(20);
  assert.equal(queue.getSnapshot().status, "unconfirmed");
  assert.equal(queue.dispatch({ type: "resume" }, 3), false);
  resolve(applied(key, updated));
  await sleep(0);
  assert.equal(queue.getSnapshot().status, "idle");
  assert.equal(queue.getSnapshot().snapshot.revision, 3);
  assert.equal(queue.getSnapshot().snapshot.paused, true);
  assert.equal(queue.settle(applied(key, updated)), false);
});

for (const [name, render] of [
  ["React", (props) => renderToStaticMarkup(createElement(ReactQueue, props))],
  ["Vue", (props) => renderToString(createSSRApp({ render: () => h(VueQueue, props) }))],
]) test(name + " queue is opt-in, escaped and localized, with disabled incompatible actions", async () => {
  const snapshot = source();
  const html = await render({ queue: createFollowupQueue(snapshot) });
  assert.doesNotMatch(html, /<button|private-|<Note>/);
  assert.match(html, /&lt;Note&gt;/);
  snapshot.items[1].model = "another";
  const queue = createFollowupQueue(snapshot, { submit() {} });
  const controls = await render({ queue, labels: { model: "模型不同", title: "跟进消息" } });
  assert.match(controls, /跟进消息/);
  assert.match(controls, /模型不同/);
  assert.match(controls, /data-action="batch"[^>]*disabled/);
  assert.match(controls, /data-action="withdraw"/);
  queue.dispose();
});

test("same-revision full receipts unlock a partial push without resending the command", async () => {
  for (const recover of [false, true]) {
    const initial = source();
    initial.items.pop();
    const committed = next(initial, send).snapshot;
    const calls = [], checks = [];
    const queue = createFollowupQueue(initial, {
      submit(op) {
        calls.push(op);
        return recover ? { ...op, status: "unconfirmed" } : applied(op, committed);
      },
      check(key) {
        checks.push(key);
        return applied(key, committed);
      },
    });
    assert.ok(queue.dispatch(send, 1));
    assert.ok(queue.replace({ ...committed, complete: false, items: [] }));
    await sleep(0);
    if (recover) {
      assert.equal(queue.getSnapshot().status, "unconfirmed");
      assert.ok(queue.check());
      await sleep(0);
      assert.equal(checks[0].clientRequestId, calls[0].clientRequestId);
    }
    assert.equal(queue.getSnapshot().status, "idle");
    assert.equal(queue.getSnapshot().pending, undefined);
    assert.deepEqual(queue.getSnapshot().snapshot, committed);
    assert.equal(calls.length, 1);
    assert.equal(queue.replace({ ...committed, complete: false, items: [] }), false);
    assert.equal(queue.getSnapshot().snapshot.complete, true);
    queue.dispose();
  }
});

test("partial queue upgrades require unchanged pause state, row details and relative order", () => {
  const full = source(), [a, b, c] = full.items;
  const partial = { ...full, complete: false, items: [a, c] };
  const queue = createFollowupQueue(partial);
  for (const invalid of [
    { ...full, paused: true },
    { ...full, items: [a, b] },
    { ...full, items: [c, b, a] },
    { ...full, items: [a, b, { ...c, attachmentScope: "other" }] },
    { ...full, items: [a, b, { ...c, text: "changed" }] },
  ]) assert.throws(() => queue.replace(invalid), /Conflicting/);
  assert.equal(queue.getSnapshot().snapshot.complete, false);
  assert.ok(queue.replace(full));
  assert.equal(queue.replace(partial), false);
  assert.equal(queue.replace(full), false);
  assert.throws(() => queue.replace({ ...partial, items: [c, a] }), /Conflicting/);
  assert.deepEqual(queue.getSnapshot().snapshot.items.map(item => item.id), ["a", "b", "c"]);
});


test("enqueue appends by default and can insert the next turn atomically", () => {
  const item = {
    id: "d", text: "Draft d", workspaceRef: "w", model: "model",
    attachmentScope: "private-grant", batchKey: "private-policy",
  };
  const appended = next(source(), { type: "enqueue", item });
  assert.equal(appended.status, "ready");
  assert.deepEqual(appended.snapshot.items.map((row) => row.id), ["a", "b", "c", "d"]);
  const inserted = next(source(), { type: "enqueue", item, position: "next" });
  assert.equal(inserted.status, "ready");
  assert.deepEqual(inserted.snapshot.items.map((row) => row.id), ["d", "a", "b", "c"]);
  assert.equal(next(source(), { type: "enqueue", item: source().items[0] }).reason, "duplicate");
  assert.equal(next(source(), { type: "enqueue", item: { ...item, text: " " } }).reason, "empty");
});
