import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  indexAgentPresence,
  selectAgentPresence,
} from "@shiluyuan/agent-ui-kit/core";
import { AgentPresence as ReactPresence } from "@shiluyuan/agent-ui-kit/react";
import { AgentPresence as VuePresence } from "@shiluyuan/agent-ui-kit/vue";

const reply = (botId = "a", conversationId = "first") => ({ botId, conversationId });
const job = (status, botId, conversationId) => ({ ...reply(botId, conversationId), status });
const select = input => selectAgentPresence({ botId: "a", ...input });

test("one bot may think, speak and run jobs in different conversations", () => {
  const snapshot = {
    pending: [reply(), reply("b", "second")],
    streaming: [reply("a", "second"), reply(null)],
    jobs: [job("running", "a", "third"), job("waiting_input", "b")],
  };
  assert.deepEqual(select(snapshot), {
    status: "speaking",
    phase: "speaking",
    queuedCount: 0,
    runningCount: 1,
    cancellingCount: 0,
    waitingChildrenCount: 0,
    waitingInputCount: 0,
    waitingApprovalCount: 0,
    waitingCount: 0,
    thinking: true,
    speaking: true,
    working: true,
    waiting: false,
    waitingInput: false,
    waitingApproval: false,
    completed: false,
    failed: false,
    activeCount: 1,
  });
  for (const [conversationId, status] of [
    ["first", "thinking"], ["second", "speaking"], ["third", "working"], ["other", "idle"],
  ]) {
    const scoped = { ...snapshot, conversationId };
    assert.equal(select(scoped).status, status);
    const index = indexAgentPresence(scoped);
    assert.deepEqual(index.get("a") ?? select({}), select(scoped));
    assert.deepEqual(index.get("b") ?? select({}), selectAgentPresence({ ...scoped, botId: "b" }));
  }
  const index = indexAgentPresence(snapshot);
  assert.deepEqual([...index.keys()].sort(), ["a", "b"]);
  assert.deepEqual(index.get("a"), select(snapshot));
  assert.equal(index.get("b").status, "waiting_input");
});

test("finishing one reply or job never ends another lane for the same bot", () => {
  const current = reply("a", "current");
  const other = reply("a", "other");
  const jobs = [job("succeeded"), job("failed", "a", "other"), job("running")];
  for (const order of [jobs, [...jobs].reverse()]) {
    const presence = select({ jobs: order, streaming: [current, other] });
    assert.equal(presence.status, "speaking");
    assert.equal(presence.activeCount, 1);
    assert.equal(presence.completed, true);
    assert.equal(presence.failed, true);
    assert.equal(select({ jobs: order, streaming: [other] }).status, "speaking");
    assert.equal(select({ jobs: order, pending: [current] }).status, "thinking");
    assert.equal(select({ jobs: order }).status, "working");
  }
  assert.equal(select({ jobs: jobs.slice(0, 2) }).status, "failed");
  assert.equal(select({ jobs: [job("succeeded")] }).status, "completed");
  assert.equal(select({ jobs: [job("failed")] }).status, "failed");
  assert.deepEqual(select({ jobs: jobs.slice(0, 2), includeTerminal: false }), select({}));
  assert.deepEqual(select({ jobs, includeTerminal: false }), select({ jobs: [job("running")] }));
});

test("input and approval waits are independent and take precedence over replies", () => {
  const pending = [reply()];
  const streaming = [reply()];
  const jobs = ["queued", "running", "waiting_children", "cancelling", "waiting_input",
    "waiting_approval", "paused", "interrupted", "ended", "cancelled"].map(s => job(s));
  const both = select({ jobs, pending, streaming });
  assert.equal(both.status, "waiting_approval");
  assert.equal(both.waiting, true);
  assert.equal(both.waitingApproval, true);
  assert.equal(both.waitingInput, true);
  assert.equal(both.thinking, true);
  assert.equal(both.speaking, true);
  assert.equal(both.working, true);
  assert.equal(both.activeCount, 6);
  const input = select({ jobs: [job("waiting_input")], streaming });
  assert.equal(input.status, "waiting_input");
  assert.equal(input.waitingApproval, false);
  assert.equal(input.working, true);
  assert.equal(select({ jobs: jobs.slice(6) }).status, "idle");
});

test("missing owners stay idle and roster lookup handles arbitrary ids", () => {
  const snapshot = {
    pending: [reply(null), reply("")],
    streaming: [reply("__proto__")],
    jobs: [job("running", "constructor")],
  };
  for (const botId of [null, "", undefined, "absent"])
    assert.deepEqual(selectAgentPresence({ ...snapshot, botId }), select({}));
  const index = indexAgentPresence(snapshot);
  assert.equal(index.size, 2);
  assert.equal(index.get("__proto__").status, "speaking");
  assert.equal(index.get("constructor").activeCount, 1);
  assert.equal(indexAgentPresence({ pending: null, streaming: null, jobs: null }).size, 0);
});

test("the roster visits each row once and leaves the source snapshot intact", () => {
  let reads = 0;
  const jobs = Object.freeze(Array.from({ length: 4096 }, (_, i) => Object.freeze({
    botId: String(i % 128),
    get conversationId() { reads++; return "room"; },
    status: "running",
  })));
  const index = indexAgentPresence(Object.freeze({ jobs, conversationId: "room" }));
  assert.equal(index.size, 128);
  assert.equal(index.get("0").activeCount, 32);
  assert.equal(reads, jobs.length);
});

for (const [name, render] of [
  ["React", props => renderToStaticMarkup(createElement(ReactPresence, props))],
  ["Vue", props => renderToString(createSSRApp({ render: () => h(VuePresence, props) }))],
]) {
  test(name + " renders localized status as text and announces only when requested", async () => {
    const presence = select({ jobs: [job("waiting_approval")] });
    const html = await render({ presence, labels: { waiting_approval: "<审批>" }, announce: true });
    assert.match(html, /class="auk-presence"/);
    assert.match(html, /data-status="waiting_approval"/);
    assert.match(html, /role="status"/);
    assert.match(html, /&lt;审批&gt;/);
    const idle = await render({ presence: select({}), labels: { speaking: "正在说话" } });
    assert.match(idle, /data-status="idle"/);
    assert.match(idle, />Idle</);
    assert.doesNotMatch(idle, /role="status"/);
  });
}

test("job phases retain parallel facts, without attributing another room's queue", () => {
  const queue = Object.freeze({ position: 2, of: 3, waitingForBotId: "b" });
  const queued = { ...job("queued"), queue, lastRetryAt: 130 };
  const jobs = [queued, { ...job("running"), lastRetryAt: 140 }, job("waiting_children"),
    job("waiting_input"), job("waiting_input"), job("waiting_approval"), job("cancelling"),
    { ...job("failed"), lastRetryAt: 500 }, job("queued", "a", "elsewhere")];
  const scoped = { jobs, conversationId: "first", streaming: [reply()] };
  const p = select(scoped);
  assert.deepEqual(indexAgentPresence(scoped).get("a"), p);
  assert.deepEqual(select({ ...scoped, jobs: [...jobs].reverse() }), p);
  assert.equal(p.phase, "waiting_approval");
  assert.equal(p.speaking, true);
  assert.equal(p.activeCount, 7);
  assert.deepEqual([p.runningCount, p.queuedCount, p.cancellingCount, p.waitingChildrenCount,
    p.waitingInputCount, p.waitingApprovalCount, p.waitingCount], [1, 1, 1, 1, 2, 1, 3]);
  assert.equal(p.lastRetryAt, 140);
  assert.deepEqual(p.queue, queue);
  assert.equal(select({ jobs }).queue, undefined);
  assert.equal(select({ jobs: [queued], streaming: [reply()] }).phase, "speaking");
  for (const phase of ["queued", "running", "cancelling", "waiting_children"]) {
    const single = select({ jobs: [{ ...job(phase), queue }] });
    assert.equal(single.status, "working");
    assert.equal(single.phase, phase);
    assert.deepEqual(single.queue, phase === "queued" ? queue : undefined);
  }
  for (const position of [0, -1, 1.1, "2", 5])
    assert.equal(select({ jobs: [{ ...queued, queue: { position, of: 4 } }] }).queue, undefined);
});

test("phase labels render in both bindings and old hosts can still override working", async () => {
  for (const render of [
    props => renderToStaticMarkup(createElement(ReactPresence, props)),
    props => renderToString(createSSRApp({ render: () => h(VuePresence, props) })),
  ]) {
    const presence = select({ jobs: [job("queued")] });
    const text = await render({ presence });
    assert.match(text, /data-status="working"/);
    assert.match(text, /data-phase="queued"/);
    assert.match(text, />Queued</);
    assert.match(await render({ presence, labels: { working: "忙碌" } }), />忙碌</);
    assert.match(await render({ presence, labels: { queued: "<排队>" } }), />&lt;排队&gt;</);
  }
});
