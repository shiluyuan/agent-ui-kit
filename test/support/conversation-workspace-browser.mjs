import { createElement as react } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h as vue } from "vue";
import { createConversationWorkspace } from "@shiluyuan/agent-ui-kit/core";
import * as ReactKit from "@shiluyuan/agent-ui-kit/react";
import * as VueKit from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";
import { fixture, scope, receipt, prompt, row } from "./session-fixture.mjs";

const posts = [];
let allowed = true;
let pending = [prompt("another")];
const host = fixture({
  listSessions: async (filter) => {
    if (!allowed) throw { status: 403 };
    return {
      revision: 1,
      nextCursor: null,
      groups: [{ groupId: "g", name: "周报", position: 0, revision: 1 }],
      items: [row("A"), row("B", { groupId: "g" })].filter(
        (r) => !filter.groupId || filter.groupId === r.groupId,
      ),
    };
  },
  submitTurn: async (body) => {
    posts.push(body);
    return receipt(body);
  },
  describeSession: async ({ sessionId }) => ({
    sessionId,
    version: 1,
    active: sessionId === "B" ? { runId: "live" } : null,
    expectedTurnId: "native",
    capabilities: { steer: sessionId === "B", share: true, queue: true, resume: true },
  }),
  delivery: async ({ runId }) => ({
    runId,
    delivery: "partial",
    tasks: [],
    unconfirmedTools: false,
    canResume: true,
  }),
  pendingRequests: async () => pending,
  submitControl: async (body) => {
    posts.push(body);
    if (body.type === "approve") pending = [];
    return receipt(body);
  },
});
const workspace = createConversationWorkspace({ ...scope, host });
window.scenario = {
  posts,
  deny: () => {
    allowed = false;
    return workspace.refresh();
  },
};
const root = document.querySelector("main");
const params = new URLSearchParams(location.search);
const parts = [
  "SessionNavigator",
  "QuestionNavigator",
  "TurnHistory",
  "WorkspaceComposer",
  "AnswerSharePreview",
  "AccountInbox",
];
const props = { density: "compact", theme: "light" };
const attrs = (key) => (key === "AccountInbox" ? { inbox: workspace.inbox, key } : { workspace, key });
async function mount() {
  await workspace.refresh();
  await workspace.select("A");
  if (params.get("framework") === "vue") {
    createApp({
      render: () => vue(VueKit.AgentUI, props, () => parts.map((key) => vue(VueKit[key], attrs(key)))),
    }).mount(root);
  } else {
    createRoot(root).render(
      react(ReactKit.AgentUI, props, ...parts.map((key) => react(ReactKit[key], attrs(key)))),
    );
  }
}
void mount();
