import assert from "node:assert/strict";
import test from "node:test";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { InteractionCard } from "@shiluyuan/agent-ui-kit/vue";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
import { id, seal, view } from "./support/scenario.mjs";

test("completed interactions show ordered prompts and escaped labels in both bindings", async () => {
  const options = [
    { id: "opt_x", label: "客户" },
    { id: "opt_y", label: "同事" },
  ];
  const state = replayEvents(
    id,
    seal([
      ["run.started", {}],
      [
        "interaction.requested",
        {
          requestId: "q",
          title: "补充说明",
          questions: [
            {
              id: "who",
              kind: "multiple",
              prompt: "读者",
              options,
              required: true,
            },
            { id: "note", kind: "text", prompt: "备注", required: true },
            {
              id: "only",
              kind: "single",
              prompt: "负责人",
              options,
              required: false,
            },
          ],
        },
      ],
      [
        "interaction.answered",
        { requestId: "q", answers: { note: "<img>", who: ["opt_y", "opt_x"] } },
      ],
    ]),
  );
  const entry = [...state.entries.values()].find(
    (e) => e.kind === "interaction",
  );
  const vue = await renderToString(
    createSSRApp({
      render: () => h(InteractionCard, { sessionId: id, entry }),
    }),
  );
  for (const html of [view(state), vue]) {
    assert.match(html, /读者.*同事 · 客户.*备注.*&lt;img&gt;.*负责人.*—/s);
    assert.doesNotMatch(html, /opt_x|opt_y|<img>/);
  }
});
