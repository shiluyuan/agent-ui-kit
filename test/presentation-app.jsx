import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, defineComponent, Fragment, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { appearancePresets, httpEventSource } from "@shiluyuan/agent-ui-kit/core";
import "../dist/styles.css";

const sessionId = "presentation";
const source = httpEventSource({
  initialSnapshot: true,
  snapshot: () => "/snapshot",
  page: (c) => "/page?after=" + (c ?? 0),
  stream: (c) => "/stream?after=" + (c ?? 0),
});
const available = ["compact", "standard", "detailed", "professional"];
const detailed = () => localStorage.getItem("preset") ?? "compact";
function save(d) {
  localStorage.setItem("preset", d);
  return d;
}
const presentation = (d) => ({
  preset: d,
  display: { processGroups: d === "detailed" ? "collapsed" : "separate", extensions: ["sample.view"] },
});
async function answer(req) {
  const response = await fetch("/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!response.ok) throw Error("Retry this answer");
}
const looks = { ...appearancePresets, document: { ...appearancePresets.chat, messages: "document" } };
function postAction(path) {
  return async (intent) => {
    const response = await fetch(path, { method: "POST", body: JSON.stringify(intent) });
    if (!response.ok) throw Error("Action failed");
  };
}
const actions = { answer, resolveApproval: postAction("/approve"), openArtifact: postAction("/artifact") };
const capabilities = { answer: true, resolveApproval: true, openArtifact: true, send: true };
const isEmpty = (state) => state.entries.size === 0 && state.runs.size === 0;

function ReactHost() {
  const [detail, set] = useState(detailed);
  const [look, setLook] = useState("search");
  const live = R.useConversation({ sessionId, source });
  return (
    <R.AgentUI {...presentation(detail)} appearance={looks[look]}>
      <button onClick={() => set(save(detail === "compact" ? "detailed" : "compact"))}>Switch preset</button>
      <select aria-label="Process" value={detail} onChange={(e) => set(save(e.target.value))}>
        {available.map(id => <option key={id}>{id}</option>)}
      </select>
      <select aria-label="Appearance" value={look} onChange={(e) => setLook(e.target.value)}>
        {Object.keys(looks).map((id) => <option key={id}>{id}</option>)}
      </select>
      <R.AgentShell empty={isEmpty(live.state)} sidebar="Session history" inspector="Workspace files"
        welcome={<h2>Start searching</h2>} toolbar={<button type="button">Sources</button>}
        composer={<R.Composer sessionId={sessionId} capabilities={capabilities}
          actions={{send: postAction("/send")}} />}>
        <R.Conversation state={live.state} emptyContent={null} actions={actions}
          capabilities={capabilities} renderArtifactPreview={(e) => <span>Preview {e.value.title}</span>}
          renderEntry={(e) => e.kind === "extension" ? e.value.namespace : undefined} />
      </R.AgentShell>
    </R.AgentUI>
  );
}
const VueRows = defineComponent({
  props: { state: { type: Object, required: true } },
  setup(props) {
    const timeline = V.useTimeline(() => props.state, { customExtensions: true });
    function entry(e) {
      if (e.kind === "reasoning") return h(V.ReasoningCard, { entry: e });
      if (e.kind === "tool") return h(V.ToolCallCard, { entry: e });
      if (e.kind === "interaction") return h(V.InteractionCard, { sessionId, entry: e, answer });
      if (e.kind === "approval") return h(V.ApprovalCard, { sessionId, entry: e, resolveApproval: actions.resolveApproval });
      if (e.kind === "artifact") return h(V.ArtifactCard, { sessionId, entry: e, openArtifact: actions.openArtifact },
        { preview: () => h("span", "Preview " + e.value.title) });
      if (e.kind === "extension") return e.value.namespace;
      return e.kind === "message" ? h(V.Message, { entry: e }) : null;
    }
    return () => h("section", { class: "auk-conversation" }, timeline.value.rows.map((r) =>
      r.kind === "process"
        ? h("details", { key: r.key }, [
            h("summary", "Process steps (" + r.entries.length + ")"),
            ...r.entries.map(entry),
          ])
        : h(Fragment, { key: r.key }, [entry(r.entry)]),
    ));
  },
});
if (location.search === "?vue") {
  createApp({
    setup() {
      const detail = ref(detailed()), look = ref("search"), draft = ref("");
      const live = V.useConversation({ sessionId, source });
      return () => h(V.AgentUI, { ...presentation(detail.value), appearance: looks[look.value] }, () => [
        h("button", { onClick: () => (detail.value = save(detail.value === "compact" ? "detailed" : "compact")) }, "Switch preset"),
        h("select", { "aria-label": "Process", value: detail.value,
          onChange: (e) => (detail.value = save(e.target.value)) }, available.map(id => h("option", id))),
        h("select", { "aria-label": "Appearance", value: look.value,
          onChange: (e) => (look.value = e.target.value) }, Object.keys(looks).map((id) => h("option", id))),
        h(V.AgentShell, { empty: isEmpty(live.value.state) }, {
          default: () => h(VueRows, { state: live.value.state }),
          sidebar: () => "Session history", inspector: () => "Workspace files",
          welcome: () => h("h2", "Start searching"), toolbar: () => h("button", {type:"button"}, "Sources"),
          composer: () => h("textarea", { "aria-label": "Message", value: draft.value,
            onInput: (e) => (draft.value = e.target.value) }),
        }),
      ]);
    },
  }).mount("main");
} else createRoot(document.querySelector("main")).render(<ReactHost />);
