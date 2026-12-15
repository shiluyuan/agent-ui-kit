import assert from "node:assert/strict";
import test from "node:test";
import { createRenderer, createSSRApp, h, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  AgentUI,
  Composer,
  Inbox,
  PendingList,
  RunTree,
} from "@shiluyuan/agent-ui-kit/vue";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
import { id, seal } from "./support/scenario.mjs";

test("Vue inbox follows host routing and renders nested runs even if a child arrived first", async () => {
  const state = replayEvents(
    id,
    seal([
      ["run.started", { parentRunId: "chat", label: "Worker" }, "child"],
      ["run.started", { label: "Parent" }],
      [
        "approval.requested",
        {
          requestId: "a",
          title: "Permit",
          options: [
            { id: "yes", label: "Allow", effect: "allow", scope: "once" },
          ],
        },
        "child",
      ],
      [
        "interaction.requested",
        {
          requestId: "b",
          title: "Question",
          questions: [
            { id: "note", kind: "text", prompt: "Note", required: true },
          ],
        },
      ],
    ]),
  );
  const html = await renderToString(
    createSSRApp({
      render: () =>
        h(
          AgentUI,
          {
            labels: { agents: "执行树", send: "发送" },
            display: { approvals: "host" },
          },
          () => [
            h(RunTree, { state }),
            h(Inbox, {
              state,
              routedOnly: true,
              capabilities: { resolveApproval: true },
              actions: {
                resolveApproval() {
                  assert.fail("SSR cannot submit");
                },
              },
            }),
            h(Composer, {
              sessionId: id,
              initialText: "draft <one>",
              capabilities: { send: true },
              actions: {
                send() {
                  assert.fail("SSR cannot send");
                },
              },
            }),
          ],
        ),
    }),
  );
  assert.equal(Inbox, PendingList);
  assert.match(html, /执行树.*Parent.*<ul><li>Worker/);
  assert.match(html, /Permit.*Allow/);
  assert.doesNotMatch(html, /Question/);
  assert.match(html, /draft &lt;one&gt;.*发送/);
  const readonly = await renderToString(
    createSSRApp({
      render: () =>
        h(PendingList, {
          state,
          actions: { resolveApproval() {}, answer() {} },
        }),
    }),
  );
  assert.match(readonly, /Permit.*Question.*<fieldset disabled/);
  assert.doesNotMatch(readonly, /Allow/);
});

// Capture the current form's handlers without a DOM. Use the actual Vue update
// scheduler to exercise disposal and keyed replacements while promises are live.
function mountComposer(actions) {
  const options = ref({ sessionId: "one" });
  const nodes = new Map();
  const renderer = createRenderer({
    createElement(tag) {
      const node = {};
      nodes.set(tag, node);
      return node;
    },
    createText: () => ({}),
    createComment: () => ({}),
    patchProp(node, key, _old, value) {
      node[key] = value;
    },
    setText() {},
    setElementText() {},
    insert() {},
    remove() {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  const app = renderer.createApp({
    render: () =>
      h(Composer, {
        actions,
        capabilities: { send: true, steer: true },
        ...options.value,
      }),
  });
  app.mount({});
  return {
    options,
    nodes,
    unmount: () => app.unmount(),
    fill: (value) =>
      nodes.get("textarea").onInput({ currentTarget: { value } }),
    submit: () => nodes.get("form").onSubmit({ preventDefault() {} }),
  };
}

test("Vue composer rejects duplicate submissions, preserves edits and isolates late completions", async (t) => {
  const calls = [];
  const first = Promise.withResolvers(),
    second = Promise.withResolvers();
  const view = mountComposer({
    send(req) {
      calls.push(req);
      return calls.length === 1 ? first.promise : second.promise;
    },
    steer(req) {
      calls.push(req);
    },
  });
  t.after(view.unmount);
  view.fill(" first ");
  const sent = view.submit();
  await view.submit();
  view.fill("next");
  first.resolve();
  await sent;
  await nextTick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, "first");
  assert.equal(view.nodes.get("textarea").value, "next");
  const pending = view.submit();
  const steerTarget = { runId: "run", expectedTurnId: "turn" };
  view.options.value = { sessionId: "two", steerTarget, initialText: "steer" };
  await nextTick();
  second.resolve();
  await pending;
  await nextTick();
  assert.equal(view.nodes.get("textarea").value, "steer");
  await view.submit();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], {
    sessionId: "two",
    ...steerTarget,
    text: "steer",
    clientRequestId: calls[2].clientRequestId,
  });
  assert.equal(new Set(calls.map((x) => x.clientRequestId)).size, 3);
});
