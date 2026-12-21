import React from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, shallowRef } from "vue";
import { createDraftSync } from "@shiluyuan/agent-ui-kit/core";
import { AgentUI, DraftSyncIndicator } from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";

const main = document.querySelector("main");
const element = (tag, text = "") => {
  const node = document.createElement(tag);
  node.textContent = text;
  main.append(node);
  return node;
};
const input = element("textarea");
input.setAttribute("aria-label", "编辑草稿");
const root = element("div"), review = element("pre"), apply = element("button", "使用本地版本");
const refresh = element("button", "刷新草稿");
apply.hidden = true;
let reviewed;
apply.onclick = () => {
  sync.resolve("local", reviewed);
  review.textContent = "";
  apply.hidden = true;
};
const actions = {
  onReview() {
    reviewed = sync.getState().remote;
    review.textContent = reviewed.draft;
    apply.hidden = false;
  },
  onRetry() { void sync.flush(); },
};
function indicator() {
  if (location.search === "?vue") {
    const status = shallowRef("idle");
    createApp({
      render: () => h(V.AgentUI, { theme: "dark" }, () =>
        h(V.DraftSyncIndicator, { ...actions, status: status.value })),
    }).mount(root);
    return next => { status.value = next; };
  }
  const app = createRoot(root);
  return status => app.render(<AgentUI><DraftSyncIndicator status={status} {...actions} /></AgentUI>);
}
const show = indicator();
async function send(signal, change) {
  const response = await fetch("/draft", {
    signal, cache: "no-store",
    ...(change && { method: "POST", body: JSON.stringify(change) }),
  });
  if (!response.ok) throw Object.assign(new Error(), { status: response.status });
  return response.json();
}
const sync = createDraftSync({
  online: navigator.onLine, delayMs: 30, retryMs: [],
  key: () => crypto.randomUUID(),
  read: signal => send(signal),
  write: (change, signal) => send(signal, change),
  onChange({ status, draft, base, pending, synced }) {
    sessionStorage.setItem("local-fixture", JSON.stringify({ draft, base, pending, synced }));
    if (input.value !== (draft ?? "")) input.value = draft ?? "";
    show(status);
  },
});
input.oninput = () => sync.edit(input.value);
refresh.onclick = () => void sync.refresh();
window.addEventListener("offline", () => sync.setOnline(false));
window.addEventListener("online", () => sync.setOnline(true));
void sync.start(JSON.parse(sessionStorage.getItem("local-fixture")));
