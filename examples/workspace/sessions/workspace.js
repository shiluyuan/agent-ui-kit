import {
  createConversationWorkspace,
  createWorkspaceHttpClient,
} from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./style.css";

export function connect() {
  const prefix = "sessions:local:local:local-tab:";
  const workspace = createConversationWorkspace({
    accountId: "local",
    workspaceId: "local",
    authEpoch: "local-tab",
    host: createWorkspaceHttpClient(),
    queue: true,
    memory: __WORKSPACE_MEMORY__,
    readControls: () => JSON.parse(sessionStorage.getItem(prefix + "controls") || "[]"),
    saveControls: (tickets) =>
      sessionStorage.setItem(prefix + "controls", JSON.stringify(tickets)),
    readLocal: (key) =>
      JSON.parse(sessionStorage.getItem(prefix + "draft:" + key) || "null") ?? undefined,
    saveLocal: (key, value) =>
      sessionStorage.setItem(prefix + "draft:" + key, JSON.stringify(value)),
    onDenied() {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(prefix)) sessionStorage.removeItem(key);
    },
  });
  let stopped = false,
    timer,
    reading = false;
  async function poll() {
    if (stopped || reading) return;
    reading = true;
    clearTimeout(timer);
    try {
      if (!document.hidden) await workspace.sync();
    } finally {
      reading = false;
      if (!stopped)
        timer = setTimeout(
          poll,
          workspace.getSnapshot().sessions.some((s) => s.active) ? 350 : 1600,
        );
    }
  }
  async function start() {
    if (!(await workspace.refresh()) || stopped) return;
    const first = workspace.getSnapshot().sessions[0];
    if (!workspace.getSnapshot().sessionId) {
      if (first) await workspace.select(first.sessionId);
      else await workspace.newSession();
    }
  }
  void start().finally(poll);
  document.addEventListener("visibilitychange", poll);
  window.addEventListener("online", poll);
  window.addEventListener(
    "pagehide",
    (e) => {
      if (e.persisted) return;
      stopped = true;
      clearTimeout(timer);
      workspace.dispose();
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll);
    },
    { once: true },
  );
  return workspace;
}
export const engine = __LOCAL_ECHO__ ? "本地回显" : "模型已配置";
