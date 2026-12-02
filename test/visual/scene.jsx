import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h } from "vue";
import * as ReactKit from "@shiluyuan/agent-ui-kit/react";
import * as VueKit from "@shiluyuan/agent-ui-kit/vue";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
import { templateAppearance } from "../../examples/template-appearance.mjs";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./scene.css";

const query = new URLSearchParams(location.search);
const recipe = query.get("recipe");
const stage = query.get("stage");
const root = document.querySelector("main");
root.dataset.recipe = recipe;
const sessionId = "template-review";
const events = [
  ["run.started", {}],
  ["message.completed", { messageId: "ask", role: "user", text: "Compare the two project notes." }],
  ["message.delta", { messageId: "reply", role: "assistant", text: "I found a difference in the release dates." }],
  ["tool.started", { callId: "read", name: "Read project notes" }],
  ["tool.completed", {
    callId: "read", name: "Read project notes", status: "succeeded",
    output: "Release A: Monday\nRelease B: Friday",
  }],
  ["message.completed", {
    messageId: "reply", role: "assistant",
    text: "The notes list Monday and Friday. The review is ready.",
  }],
  ["approval.requested", {
    requestId: "export", title: "Export the comparison?",
    options: [{ id: "allow", label: "Allow export", effect: "allow", scope: "once" }],
  }],
];
const counts = { empty: 0, streaming: 3, tool: 5, approval: 7 };
const state = replayEvents(sessionId, events.slice(0, counts[stage]).map(([type, data], i) => ({
  version: 1, sessionId, runId: "review", sequence: i + 1, id: String(i + 1),
  createdAt: "2026-01-01T00:00:00Z", type, data,
})));
const empty = stage === "empty";
const workspace = recipe === "solid-glass";
const search = recipe === "morphic";
const settings = { ...templateAppearance[recipe], preset: "detailed" };
const categories = ["Decide", "Troubleshoot", "How to", "Understand", "Create"];

// The host owns the content inside each slot.
function regions(tag) {
  const title = search ? "What would you like to know?" : "Start a conversation";
  const welcome = tag("div", { className: "intro" },
    search && tag("span", { className: "search-mark", "aria-hidden": true }, "••"),
    tag("h1", {}, title));
  const input = tag("div", { className: "input-panel" },
    tag("textarea", { "aria-label": "Message", placeholder: search ? "Ask anything…" : "Write a message…" }),
    tag("div", { className: "input-actions" },
      tag("button", { type: "button" }, search ? "Quick" : "Model"),
      tag("button", { type: "button", "aria-label": "Send message" }, "↑")));
  const suggestions = search && empty && tag("div", { className: "suggestions" },
    ...categories.map(name => tag("button", { type: "button", key: name }, name)));
  return {
    welcome, composer: tag("div", {}, input, suggestions),
    sidebar: workspace && tag("p", {}, "Survey of project notes"),
    inspector: workspace && tag("div", {}, tag("p", {}, "release-notes.md"), tag("p", {}, "Background tasks")),
  };
}

function vueTag(type, props, ...children) {
  const { className, ...attrs } = props;
  return h(type, { ...attrs, class: className }, children.filter(child => child !== false));
}

const previewApproval = () => {};
if (query.get("framework") === "vue") {
  const Rows = {
    setup() {
      const view = VueKit.useTimeline(state);
      return () => h("section", { class: "auk-conversation" }, view.value.rows.map(({ entry }) => {
        const key = entry.key;
        if (entry.kind === "message") return h(VueKit.Message, { entry, key });
        if (entry.kind === "tool") return h(VueKit.ToolCallCard, { entry, key });
        return h(VueKit.ApprovalCard, { entry, key, sessionId, resolveApproval: previewApproval });
      }));
    },
  };
  createApp({
    render() {
      const parts = regions(vueTag);
      return h(VueKit.AgentUI, settings, () => h(VueKit.AgentShell, { empty, inspectorLabel: "Files" }, {
        default: () => h(Rows),
        welcome: () => parts.welcome,
        composer: () => parts.composer,
        ...(workspace ? { sidebar: () => parts.sidebar, inspector: () => parts.inspector } : {}),
      }));
    },
  }).mount(root);
} else {
  createRoot(root).render(<ReactKit.AgentUI {...settings}>
    <ReactKit.AgentShell {...regions(React.createElement)} empty={empty} inspectorLabel="Files">
      <ReactKit.Conversation state={state} emptyContent={null}
        actions={{ resolveApproval: previewApproval }} capabilities={{ resolveApproval: true }} />
    </ReactKit.AgentShell>
  </ReactKit.AgentUI>);
}
