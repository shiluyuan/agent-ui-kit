import assert from "node:assert/strict";
import test from "node:test";
import { createSSRApp, createRenderer, h, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { AgentUI, useConversation } from "@shiluyuan/agent-ui-kit/vue";

test("Vue SSR uses the shared scoped theme without starting a transport", async () => {
  let reads = 0;
  const app = createSSRApp({
    setup() {
      const live = useConversation({
        sessionId: "ssr",
        source: {
          readPage() {
            reads++;
            throw Error("unexpected");
          },
        },
      });
      return () =>
        h(
          AgentUI,
          { tokens: { fontSizeBody: 16, lineHeight: 1.5 } },
          () => live.value.connection,
        );
    },
  });
  const html = await renderToString(app);
  assert.match(html, /--auk-text-body:16px/);
  assert.match(html, /--auk-leading:1.5/);
  assert.match(html, /connecting/);
  assert.equal(reads, 0);
});

test("switching Vue sessions aborts old reads and unmount cleans up the current stream", async () => {
  const session = ref("first"),
    pending = [],
    stopped = [];
  const source = {
    readPage(_cursor, signal) {
      return new Promise((done) => pending.push({ signal, done }));
    },
    subscribe(cursor) {
      return () => stopped.push(cursor);
    },
  };
  let live;
  const renderer = createRenderer({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText() {},
    setElementText() {},
    insert() {},
    remove() {},
    patchProp() {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  const app = renderer.createApp({
    setup() {
      live = useConversation({ sessionId: session, source });
      return () => h("div");
    },
  });
  app.mount({});
  assert.equal(pending.length, 1);
  session.value = "second";
  assert.ok(pending[0].signal.aborted);
  assert.equal(live.value.state.sessionId, "second");
  pending[0].done({ events: [], nextCursor: "old" });
  pending[1].done({ events: [], nextCursor: "new" });
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
  assert.equal(live.value.connection, "connected");
  app.unmount();
  assert.deepEqual(stopped, ["new"]);
  assert.ok(pending[1].signal.aborted);
});
