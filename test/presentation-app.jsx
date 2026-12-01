import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, defineComponent, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";
import "../dist/styles.css";

const sessionId = "presentation";
const source = httpEventSource({
  initialSnapshot: true,
  snapshot: () => "/snapshot",
  page: (c) => "/page?after=" + (c ?? 0),
  stream: (c) => "/stream?after=" + (c ?? 0),
});
const detailed = () => localStorage.getItem("preset") === "detailed";
function save(d) {
  localStorage.setItem("preset", d ? "detailed" : "compact");
  return d;
}
const presentation = (d) => ({
  preset: d ? "detailed" : "compact",
  display: { processGroups: "collapsed", extensions: ["sample.view"] },
});
async function answer(req) {
  const response = await fetch("/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!response.ok) throw Error("Retry this answer");
}
function ReactHost() {
  const [detail, set] = useState(detailed);
  const live = R.useConversation({ sessionId, source });
  return (
    <R.AgentUI {...presentation(detail)}>
      <button onClick={() => set(save(!detail))}>Switch preset</button>
      <R.Conversation
        state={live.state}
        actions={{ answer }}
        capabilities={{ answer: true }}
        renderEntry={(e) =>
          e.kind === "extension" ? e.value.namespace : undefined
        }
      />
    </R.AgentUI>
  );
}
const VueRows = defineComponent({
  setup() {
    const live = V.useConversation({ sessionId, source });
    const timeline = V.useTimeline(() => live.value.state, {
      customExtensions: true,
    });
    function entry(e) {
      if (e.kind === "reasoning") return h(V.ReasoningCard, { entry: e });
      if (e.kind === "tool") return h(V.ToolCallCard, { entry: e });
      if (e.kind === "interaction")
        return h(V.InteractionCard, { sessionId, entry: e, answer });
      if (e.kind === "approval")
        return h(V.ApprovalCard, { sessionId, entry: e });
      if (e.kind === "extension") return e.value.namespace;
      return e.kind === "message" ? e.text : null;
    }
    return () =>
      timeline.value.rows.map((r) =>
        r.kind === "process"
          ? h("details", { key: r.key }, [
              h("summary", "Process steps (" + r.entries.length + ")"),
              ...r.entries.map(entry),
            ])
          : h("div", { key: r.key }, [entry(r.entry)]),
      );
  },
});
if (location.search === "?vue") {
  createApp({
    setup() {
      const detail = ref(detailed());
      return () =>
        h(V.AgentUI, presentation(detail.value), () => [
          h(
            "button",
            { onClick: () => (detail.value = save(!detail.value)) },
            "Switch preset",
          ),
          h(VueRows),
        ]);
    },
  }).mount("main");
} else createRoot(document.querySelector("main")).render(<ReactHost />);
