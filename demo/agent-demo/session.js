import {
  createConversationWorkspace,
  createWorkspaceHttpClient,
} from "@shiluyuan/agent-ui-kit/core";
import { useSyncExternalStore } from "react";
export const replay = __REPLAY__;
export const active = (row) =>
  !!row &&
  !["succeeded", "failed", "cancelled", "canceled", "interrupted", "aborted", "expired"].includes(
    row.status,
  );
export const agentNo = (id) => Number(/^agent-demo-([0-5])-/.exec(id)?.[1] || 0);
const empty = {
  items: [],
  sessionId: "agent-demo-0-local",
  sessions: [],
  ready: false,
  configured: true,
  online: true,
  draft: "",
};
function observable() {
  let view = empty;
  const listeners = new Set();
  return {
    subscribe: (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    get: () => view,
    update: (patch) => {
      view = { ...view, ...patch };
      listeners.forEach((f) => f());
    },
  };
}
function liveController() {
  const bus = observable(),
    host = createWorkspaceHttpClient(),
    details = new Map(),
    ends = new Map();
  const workspace = createConversationWorkspace({
    host,
    accountId: "local",
    workspaceId: "local",
    authEpoch: "agent-demo-tab",
    pageSize: 60,
  });
  const key = (i) => "agent-demo-" + i + "-" + crypto.randomUUID();
  const drafts = new Map();
  let ready = false,
    stop = false,
    reading = false,
    timer,
    started,
    configured = true,
    model,
    choice = 0;
  function render() {
    const s = workspace.getSnapshot(),
      sessionId = s.sessionId;
    if (!ready || !sessionId) return;
    const items = (s.window?.items || []).map((t) => {
      const d = details.get(t.runId);
      return {
        question: t.question,
        answer: t.answer || "",
        createdAt: t.createdAt,
        status: t.status,
        runId: t.runId,
        events: d?.events || [],
        elapsed: ends.get(t.runId),
      };
    });
    const pending = s.submission;
    if (
      pending &&
      ["sending", "accepted"].includes(pending.state) &&
      !items.some((t) => t.runId === pending.receipt?.runId)
    ) {
      items.push({
        question: pending.input.text,
        runId: pending.receipt?.runId || "sending",
        answer: "",
        createdAt: started || Date.now(),
        events: [],
        status: "sending",
      });
    }
    const sessions = s.sessions.filter((t) => /^agent-demo-[0-5]-/.test(t.sessionId));
    bus.update({
      items,
      sessionId,
      sessions,
      draft: s.draft.text,
      ready: true,
      model,
      configured,
      online: s.connection !== "disconnected",
      error: ["rejected", "unconfirmed", "retryable"].includes(pending?.state)
        ? "提交未确认，请检查连接和对话记录。"
        : "",
    });
  }
  workspace.subscribe(render);
  async function poll() {
    if (stop || reading) return;
    reading = true;
    try {
      await workspace.sync();
      const s = workspace.getSnapshot(),
        sessionId = s.sessionId;
      for (const t of (s.window?.items || []).slice().reverse()) {
        const prev = details.get(t.runId);
        const final = !active(t);
        if (final && prev?.done) continue;
        if (active(t) && !prev) ends.set(t.runId, null);
        if (final && ends.get(t.runId) === null)
          ends.set(t.runId, Math.max(1, Date.now() - t.createdAt));
        if (prev && prev.seq === t.lastSequence && !final) continue;
        if (sessionId !== workspace.getSnapshot().sessionId) break;
        const page = await host.readRunDetails({ sessionId, runId: t.runId });
        const events = page.events.filter((e) =>
          ["tool.started", "tool.completed", "reasoning.completed"].includes(e.type),
        );
        details.set(t.runId, { events, seq: t.lastSequence, done: final });
      }
      render();
    } catch {
      bus.update({ online: false });
    } finally {
      reading = false;
      if (!stop) timer = setTimeout(poll, bus.get().items.some(active) ? 180 : 1400);
    }
  }
  async function go(i, id, fresh = false) {
    const currentChoice = ++choice;
    const older = workspace
      .getSnapshot()
      .sessions.find((s) => s.sessionId.startsWith("agent-demo-" + i + "-"));
    const dest = fresh ? null : id || drafts.get(i) || older?.sessionId;
    if (dest) await workspace.select(dest);
    else await workspace.newSession(key(i));
    if (choice !== currentChoice) return;
    drafts.set(i, workspace.getSnapshot().sessionId);
    ready = true;
    render();
    clearTimeout(timer);
    void poll();
  }
  async function start() {
    try {
      const cfg = await (await fetch("/configured")).json();
      configured = cfg.configured;
      model = cfg.model;
      await workspace.refresh();
      if (!choice) await go(0);
    } catch {
      bus.update({ online: false });
      if (!stop) timer = setTimeout(start, 2500);
    }
  }
  void start();
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted) {
      stop = true;
      clearTimeout(timer);
      workspace.dispose();
    }
  });
  return {
    ...bus,
    go,
    edit: (text) => workspace.edit({ text }),
    send: async (text) => {
      if (!text.trim() || active(bus.get().items.at(-1)) || !configured) return false;
      started = Date.now();
      workspace.edit({ text: text.trim() });
      const ok = await workspace.send();
      clearTimeout(timer);
      void poll();
      return ok;
    },
    cancel: () => {
      const t = bus.get().items.at(-1);
      if (t && t.status !== "sending")
        return workspace.control({ type: "cancel", runId: t.runId });
    },
  };
}
function playback(data) {
  const bus = observable();
  let token = 0;
  const turns = data.turns;
  const show = (items, draft = "") =>
    bus.update({
      ready: true,
      items,
      draft,
      sessions: items.length
        ? [
            {
              sessionId: empty.sessionId,
              title: turns[0].question,
              lastActivityAt: items.at(-1).createdAt,
            },
          ]
        : [],
    });
  show(turns.slice(0, 1));
  async function play(index) {
    const id = ++token;
    const t = turns[index];
    if (!t) return;
    const before = turns.slice(0, index);
    const wait = (t) => new Promise((r) => setTimeout(r, t));
    const frames = t.frames?.length
      ? t.frames
      : [
          { at: 0, characters: 0, count: 0 },
          { at: 1, characters: t.answer.length, count: t.events.length },
        ];
    let last = 0;
    for (const f of frames) {
      await wait(Math.min(1150, Math.max(30, (f.at - last) * 0.84)));
      if (id !== token) return;
      last = f.at;
      show([
        ...before,
        {
          ...t,
          status: "running",
          elapsed: undefined,
          answer: t.answer.slice(0, f.characters),
          events: t.events.slice(0, f.count),
        },
      ]);
    }
    await wait(240);
    if (id === token) show([...before, t]);
  }
  return {
    ...bus,
    play,
    cancel: () => {
      token++;
      show(turns.slice(0, Math.max(0, bus.get().items.length - 1)));
    },
    go: () => {
      token++;
      show(turns.slice(0, 1));
    },
    edit: () => {},
    send: () => play(bus.get().items.length),
  };
}
export const session = replay ? playback(replay) : liveController();
export const useSession = () => useSyncExternalStore(session.subscribe, session.get);
