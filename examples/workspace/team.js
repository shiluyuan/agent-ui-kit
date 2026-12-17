import { post } from "./transport.js";

export const members = [
  { id: "plan", name: "策划", focus: "拆解目标与里程碑", glyph: "◇" },
  { id: "build", name: "工程", focus: "设计实现与测试方案", glyph: "⌘" },
  { id: "review", name: "评审", focus: "识别风险与遗漏", glyph: "◎" },
];

function newRoom(id = crypto.randomUUID(), title = "") {
  return {
    id,
    title,
    draft: "",
    composing: false,
    revision: 0,
    lanes: members.map((member) => ({
      ...member,
      sessionId: "team_" + id + "_" + member.id,
      selected: true,
      connection: "connecting",
    })),
  };
}

export function status(lane) {
  if (lane.stopping) return "正在停止";
  if (lane.sending) return "正在发送";
  if (lane.connection !== "connected") return "连接中";
  if (lane.receipt) return "已接单";
  const last = lane.active || lane.latest;
  if (!last) return "就绪";
  return (
    {
      queued: "排队中",
      succeeded: "已完成",
      failed: "失败",
      interrupted: "已中断",
      cancelled: "已停止",
      waiting_input: "等待补充",
      waiting_approval: "等待审批",
      paused: "已暂停",
    }[last.status] || "执行中"
  );
}

const busy = (lane) =>
  lane.active || lane.sending || lane.receipt || lane.stopping;
export function canSend(room) {
  const targets = room.lanes.filter((l) => l.selected);
  return Boolean(
    room.draft.trim() &&
    !room.composing &&
    targets.length &&
    targets.every((l) => l.connection === "connected" && !busy(l) && !l.retry),
  );
}

// One scope per room and member. A late response always updates the originating
// lane, even if the user is already typing in a different room.
export function createTeam() {
  const listeners = new Set();
  const notify = () => {
    for (const update of listeners) update();
  };
  const team = {
    rooms: [],
    room: null,
    backend: "",
    offline: false,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    start() {
      const controller = new AbortController();
      const { signal } = controller;
      let timer;
      async function load() {
        try {
          const res = await fetch("/sessions", {
            signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          });
          if (!res.ok) throw Error();
          const { sessions, backend } = await res.json();
          if (signal.aborted) return;
          const rooms = new Map();
          for (const { sessionId, title } of sessions) {
            const id = /^team_([a-f0-9-]{36})_(?:plan|build|review)$/.exec(
              sessionId,
            )?.[1];
            if (id && !rooms.has(id)) rooms.set(id, newRoom(id, title));
          }
          team.backend = backend;
          team.offline = false;
          team.rooms = [...rooms.values()];
          if (!team.rooms.length) team.rooms.push(newRoom());
          team.choose(rooms.get(history.state?.teamRoom) || team.rooms[0]);
        } catch {
          if (!signal.aborted) {
            team.offline = true;
            notify();
            timer = setTimeout(load, 3000);
          }
        }
      }
      load();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    },
    choose(room) {
      if (team.room) team.room.composing = false;
      team.room = room;
      for (const lane of room.lanes) lane.connection = "connecting";
      history.replaceState({ teamRoom: room.id }, "");
      notify();
    },
    add() {
      const room = newRoom();
      team.rooms.unshift(room);
      team.choose(room);
    },
    report(sessionId, { connection, active, latest }) {
      const lane = team.room?.lanes.find((l) => l.sessionId === sessionId);
      if (!lane) return;
      Object.assign(lane, { connection, active, latest });
      if (latest && (latest.id === lane.receipt || active?.id === lane.receipt))
        lane.receipt = null;
      notify();
    },
    edit(value) {
      team.room.draft = value;
      team.room.revision++;
      notify();
    },
    compose(value) {
      team.room.composing = value;
      notify();
    },
    toggle(lane) {
      lane.selected = !lane.selected;
      notify();
    },
    async send() {
      const room = team.room;
      if (!canSend(room)) return;
      const input = room.draft.trim(),
        revision = room.revision;
      const targets = room.lanes.filter((l) => l.selected);
      await Promise.all(
        targets.map((l) =>
          deliver(room, l, {
            input,
            sessionId: l.sessionId,
            clientRequestId: crypto.randomUUID(),
          }),
        ),
      );
      // Unconfirmed requests retain the input on their individual retry buttons.
      if (room.revision === revision && !room.composing) room.draft = "";
      notify();
    },
    retry(lane) {
      if (lane.retry && !busy(lane) && lane.connection === "connected")
        return deliver(team.room, lane, lane.retry);
    },
    dismiss(lane) {
      if (lane.sending) return;
      lane.retry = null;
      lane.error = "";
      notify();
    },
    async stop(lane) {
      if (!lane.active || lane.stopping) return;
      const runId = lane.active.id;
      lane.stopping = true;
      lane.error = "";
      notify();
      try {
        await post("/cancel", { sessionId: lane.sessionId, runId });
      } catch {
        if (lane.active?.id === runId)
          lane.error = "未能停止，请核对当前进度。";
      } finally {
        lane.stopping = false;
        notify();
      }
    },
  };
  async function deliver(room, lane, request) {
    lane.sending = true;
    lane.error = "";
    lane.retry = null;
    notify();
    try {
      const { runId, status } = await post("/run", request);
      if (!room.title) room.title = request.input.slice(0, 42);
      // The SSE result may arrive before the HTTP receipt.
      if (
        lane.latest?.id !== runId &&
        lane.active?.id !== runId &&
        !["succeeded", "interrupted", "failed", "cancelled", "ended"].includes(
          status,
        )
      )
        lane.receipt = runId;
    } catch {
      lane.retry = request;
      lane.error = "未确认送达。核对记录后可单独重试。";
    } finally {
      lane.sending = false;
      notify();
    }
  }
  return team;
}
