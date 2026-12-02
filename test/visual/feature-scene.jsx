import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
import { templateAppearance } from "../../examples/template-appearance.mjs";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./scene.css";

const query = new URLSearchParams(location.search);
const recipe = query.get("recipe"), stage = query.get("stage");
const root = document.querySelector("main");
root.dataset.recipe = recipe;
const settings = { ...templateAppearance[recipe], preset: "detailed" };
const sessionId = "feature-review";
function replay(decision) {
  const events = [["run.started", {}]];
  if (recipe === "assistant-ui") events.push(["message.completed", {
    messageId: "reply", role: "assistant", text: "The release is ready for review.",
  }]);
  if (recipe === "kokonut") {
    events.push(["tool.started", { callId: "check", name: "Check project files" }]);
    if (stage === "loading") events.push(["tool.progress", { callId: "check", message: "Reading project files", completed: 2, total: 5 }]);
    else {
      events.push(["tool.completed", { callId: "check", name: "Check project files", status: "succeeded", output: "5 files checked" }]);
      events.push(["approval.requested", { requestId: "export", title: "Export project files?", options: [
        { id: "yes", label: "Allow export", effect: "allow", scope: "once" },
      ] }]);
      if (decision) events.push(["approval.resolved", { requestId: "export", optionId: decision }]);
    }
  }
  if (recipe === "voice-studio") events.push(["artifact.saved", {
    artifactId: "voice", version: 1, mediaType: "audio/wav", title: "Narration take 1",
  }]);
  return replayEvents(sessionId, events.map(([type, data], i) => ({
    version: 1, sessionId, runId: "main", sequence: i+1, id: String(i+1), createdAt: "2026-01-01T00:00:00Z", type, data,
  })));
}

function slots(tag, value, update) {
  const actions = entry => tag("button", { type: "button", onClick: async () => {
    await navigator.clipboard.writeText(entry.text); update("Copied");
  } }, value || "Copy reply");
  const preview = entry => entry.value.mediaType === "audio/wav" &&
    tag("audio", { controls: true, preload: "metadata", src: "/audio.wav", "aria-label": entry.value.title });
  const toolbar = recipe === "scira" && tag("details", { open: true, className: "source-menu" },
    tag("summary", {}, "Sources"), ...["Web", "Research papers", "Files"].map(name =>
      tag("label", { key: name }, tag("input", { type: "radio", name: "source", checked: (value || "Web") === name,
        onChange: () => update(name) }), name)));
  return { actions, preview, toolbar };
}
function vueTag(name, { className, ...props }, ...children) {
  return h(name, { ...props, class: className }, children);
}
const empty = recipe === "scira";
const title = { scira: "Search across sources", "assistant-ui": "Conversation", kokonut: "Project checks", "voice-studio": "Voice studio" }[recipe];

if (query.get("framework") === "react") {
  function App() {
    const [value, update] = useState("");
    const state = replay(recipe === "kokonut" && value);
    const parts = slots(React.createElement, value, update);
    return <R.AgentUI {...settings}><R.AgentShell empty={empty} welcome={<h1>{title}</h1>} toolbar={parts.toolbar}
      composer={empty && <textarea aria-label="Search query" placeholder="Ask anything…" />}>
      {!empty && <h1>{title}</h1>}
      <R.Conversation state={state} emptyContent={null}
        renderMessageActions={recipe === "assistant-ui" ? parts.actions : undefined}
        renderArtifactPreview={parts.preview} capabilities={{ resolveApproval: true }}
        actions={{ resolveApproval: intent => update(intent.optionId) }} />
    </R.AgentShell></R.AgentUI>;
  }
  createRoot(root).render(<App/>);
} else {
  const Rows = { props: ["state", "parts", "update"], setup(props) {
    const view = V.useTimeline(() => props.state);
    return () => h("section", { class: "auk-conversation" }, view.value.rows.map(({ key, entry }) => {
      if (entry.kind === "message") return h(V.Message, { key, entry }, { actions: () => props.parts.actions(entry) });
      if (entry.kind === "artifact") return h(V.ArtifactCard, { key, entry, sessionId }, { preview: () => props.parts.preview(entry) });
      if (entry.kind === "tool") return h(V.ToolCallCard, { key, entry });
      return h(V.ApprovalCard, { key, entry, sessionId, resolveApproval: intent => props.update(intent.optionId) });
    }));
  }};
  createApp({ setup() {
    const value = ref(""), update = v => { value.value = v; };
    return () => {
      const parts = slots(vueTag, value.value, update);
      return h(V.AgentUI, settings, () => h(V.AgentShell, { empty }, {
        welcome: () => h("h1", title),
        default: () => [!empty && h("h1", title), h(Rows, { state: replay(recipe === "kokonut" && value.value), parts, update })],
        ...(empty ? { toolbar: () => parts.toolbar, composer: () => h("textarea", { "aria-label": "Search query", placeholder: "Ask anything…" }) } : {}),
      }));
    };
  }}).mount(root);
}
