import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h } from "vue";
import { createToolCardRegistry, replayEvents } from "@shiluyuan/agent-ui-kit/core";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";

const registry = createToolCardRegistry({
  sales: "table", balance: "chart", export: "file", preview: "web", receipt: "custom",
});
const opened = window.opened = [];
let release;
const options = {
  registry,
  renderCustom: entry => location.search.startsWith("?vue")
    ? h("strong", "Invoice " + entry.output.number)
    : <strong>Invoice {entry.output.number}</strong>,
  async openResource(request) {
    opened.push(request);
    if (opened.length === 1) {
      await new Promise(resolve => { release = resolve; });
      throw Error("private provider details");
    }
  },
};
window.finishAttempt = () => release();
const sessionId = "sales";
async function mount() {
  const page = await fetch("/page").then(r => r.json());
  const state = replayEvents(sessionId, page.events);
  const hidden = location.search.includes("hidden");
  const display = { tools: hidden ? "hidden" : "detailed", activities: hidden ? "hidden" : "detailed", processGroups: "separate" };
  if (location.search.startsWith("?vue")) {
    createApp({
      render: () => h(V.AgentUI, { preset: "detailed", display }, () =>
        [...state.entries.values()].map(entry =>
          entry.kind === "activity" ? h(V.ActivityCard, { entry, key: entry.key }) :
          h(V.ToolCallCard, { entry, key: entry.key, mode: display.tools }, {
            output: () => h(V.ToolOutputCard, { sessionId, entry, ...options }),
          }))),
    }).mount("main");
  } else {
    createRoot(document.querySelector("main")).render(
      <R.AgentUI preset="detailed" display={display}>
        <R.Conversation state={state} toolCards={options} />
      </R.AgentUI>
    );
  }
}
void mount();
