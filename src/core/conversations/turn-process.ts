import { runDiagnosticMessage } from "../run-messages.js";
import { createConversation, type Entry, type EventType, type RunStatus } from "../types.js";
import {
  processDuration,
  processView,
  type ProcessTiming,
  type ProcessTool,
} from "../process-view.js";
import type { AgentDesign } from "../agent-design.js";
import type { Render } from "../decision-views.js";
import type { RunDetail, TurnSummary } from "./window.js";

export type ProcessGranularity = "coarse" | "medium" | "fine";
const clean = (v: unknown, max = 240) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const statuses = new Set(["succeeded", "failed", "denied", "cancelled", "unknown"]);
const states: Record<string, string> = {
  queued: "排队中",
  running: "进行中",
  succeeded: "完成",
  failed: "失败",
  interrupted: "已中断",
  cancelled: "已取消",
  ended: "已结束",
};
const actionLabels: Partial<Record<EventType, string>> = {
  "approval.requested": "请求审批",
  "approval.resolved": "审批已处理",
  "approval.expired": "审批已失效",
  "interaction.requested": "请求补充信息",
  "interaction.answered": "已收到补充信息",
  "interaction.expired": "补充请求已失效",
  "artifact.saved": "文件已保存",
  "task.linked": "已关联任务",
  "task.updated": "任务状态已更新",
  "diff.updated": "代码更改已更新",
  "run.diagnostic": "执行异常，请核实",
};
function summary(raw: unknown) {
  const v = object(raw);
  return v.visibility === "public-summary" ? clean(v.summary, 1000) : "";
}

/** Detail pages contain sparse sequence numbers. Never replay them as a complete
 * journal. Keep only explicitly public summaries and a small set of UI fields. */
export function projectTurnProcess(
  sessionId: string,
  row: TurnSummary,
  events: readonly RunDetail[],
  design: AgentDesign,
) {
  const { runId } = row;
  const allowed = new Set(design.events);
  const entries = new Map<string, Entry>();
  const hints = new Map<string, { preview?: string; arguments?: string; result?: string }>();
  const starts = new Map<string, number>();
  const times = new Map<string, ProcessTiming["spans"][number]>();
  const live = row.status === "running";
  const markers = new Map<string, { revision: number; title: string; status: string }>();
  const span = (
    e: RunDetail,
    kind: "reasoning" | "tool",
    id: string,
    start: boolean,
    end: boolean,
  ) => {
    const key = kind + ":" + id;
    const at = Date.parse(e.createdAt);
    if (!Number.isFinite(at)) return;
    if (start && !starts.has(key)) starts.set(key, at);
    const since = starts.get(key);
    if (end && since !== undefined && at >= since)
      times.set(key, { kind, id, durationMs: at - since });
  };
  let last = 0;
  for (const e of events) {
    if (
      e.runId !== runId ||
      e.sessionId !== sessionId ||
      !Number.isSafeInteger(e.sequence) ||
      e.sequence <= last ||
      !allowed.has(e.type as EventType)
    )
      continue;
    last = e.sequence;
    const d = object(e.data);
    const createdAt = e.createdAt;
    if (e.type === "reasoning.delta" || e.type === "reasoning.completed") {
      if (
        d.visibility !== "public-summary" ||
        typeof d.text !== "string" ||
        typeof d.messageId !== "string" ||
        !d.messageId
      )
        continue;
      const id = d.messageId,
        key = "reasoning:" + id;
      const prior = entries.get(key),
        done = e.type === "reasoning.completed";
      const text = (!done && prior?.kind === "reasoning" ? prior.text + d.text : d.text).slice(
        0,
        8192,
      );
      entries.set(key, {
        id,
        runId,
        key,
        createdAt,
        kind: "reasoning",
        visibility: "public-summary",
        role: "assistant",
        status: done ? "complete" : live ? "streaming" : "interrupted",
        text,
      });
      span(e, "reasoning", id, !done, done);
    } else if (
      e.type === "tool.started" ||
      e.type === "tool.completed" ||
      e.type === "tool.progress"
    ) {
      const id = typeof d.callId === "string" && d.callId ? d.callId : "event-" + e.sequence;
      const key = "tool:" + id,
        prior = entries.get(key);
      const started = e.type === "tool.started",
        finished = e.type === "tool.completed";
      const status = finished
        ? typeof d.status === "string" && statuses.has(d.status)
          ? (d.status as ProcessTool["status"])
          : "unknown"
        : !live
          ? "unknown"
          : "running";
      const name = clean(d.name, 128) || (prior?.kind === "tool" && prior.name) || "工具";
      entries.set(key, { key, id, createdAt, runId, kind: "tool", name, status, partial: "" });
      const info = hints.get(id) ?? {};
      if (started) info.arguments = summary(d.input);
      if (
        !started &&
        !finished &&
        typeof d.completed === "number" &&
        Number.isFinite(d.completed) &&
        typeof d.total === "number" &&
        Number.isFinite(d.total) &&
        d.total > 0 &&
        d.completed >= 0 &&
        d.completed <= d.total
      )
        info.preview = d.completed + " / " + d.total;
      if (finished) {
        info.result =
          object(d.output).availability === "unavailable" ? "结果暂不可用" : summary(d.output);
        info.preview = info.result;
      }
      hints.set(id, info);
      span(e, "tool", id, started, finished);
    } else if (
      design.behavior.showCommentary &&
      (e.type === "activity.snapshot" || e.type === "activity.delta")
    ) {
      if (typeof d.activityId !== "string" || !d.activityId || !Number.isSafeInteger(d.revision))
        continue;
      const key = "activity:" + d.activityId,
        prior = markers.get(key),
        revision = Number(d.revision);
      if (prior && revision <= prior.revision) continue;
      const delta = e.type === "activity.delta";
      if (delta && (!prior || prior.revision !== d.baseRevision)) continue;
      const val = delta ? object(d.changes) : d;
      const title = clean(val.title) || (delta ? prior?.title : "");
      if (!title) continue;
      const status =
        typeof val.status === "string" && Object.hasOwn(states, val.status)
          ? val.status
          : delta ? prior?.status ?? "" : "";
      markers.set(key, { revision, title, status });
      const closed = !live && (status === "running" || status === "queued");
      const display = closed ? (["interrupted", "failed", "cancelled"].includes(row.status)
        ? row.status : "ended") : status;
      entries.set(key, {
        id: d.activityId,
        runId,
        key,
        createdAt,
        kind: "message",
        role: "assistant",
        phase: "commentary",
        status: "complete",
        text: title + (display ? " · " + states[display] : ""),
      });
    } else if (e.type === "delegation.observed") {
      if (typeof d.nativeChildId !== "string" || !d.nativeChildId) continue;
      const key = "delegation:" + d.nativeChildId;
      const status = typeof d.status === "string" && Object.hasOwn(states, d.status)
        ? states[d.status] : d.phase === "ended" ? "结果未知" : "进行中";
      entries.set(key, {
        id: d.nativeChildId, runId, key, createdAt, kind: "message", role: "assistant",
        phase: "commentary", status: "complete", text: "子任务 · " + status,
      });
    } else if (Object.hasOwn(actionLabels, e.type)) {
      const key = "action:" + e.sequence;
      entries.set(key, {
        id: key,
        runId,
        key,
        createdAt,
        kind: "message",
        role: "assistant",
        phase: "commentary",
        status: "complete",
        text: (e.type === "run.diagnostic" && typeof d.code === "string"
          ? runDiagnosticMessage(d.code) : undefined) ?? actionLabels[e.type as EventType]!,
      });
    }
  }
  const state = {
    ...createConversation(sessionId),
    entries,
    runs: new Map([[runId, { id: runId, status: row.status as RunStatus, meta: {} }]]),
  };
  const timing: ProcessTiming = { sessionId, runId, spans: [...times.values()], durationMs: null };
  return { state, timing, describeTool: (tool: ProcessTool) => hints.get(tool.id) ?? {} };
}

export function renderTurnProcess<T>(
  h: Render<T>,
  sessionId: string,
  row: TurnSummary,
  events: readonly RunDetail[],
  design: AgentDesign,
  mode: ProcessGranularity,
  opened: ReadonlyMap<string, boolean>,
  toggle: (key: string, value: boolean) => void,
) {
  const projection = projectTurnProcess(sessionId, row, events, design);
  const rows = [...projection.state.entries.values()];
  const flags = design.behavior;
  if (!rows.length) return h("small", {}, "暂无可展示的公开过程");
  if (mode === "coarse") {
    const tools = rows.filter((r) => r.kind === "tool");
    const bad = tools.filter((r) => ["failed", "denied", "unknown"].includes(r.status));
    const slow = projection.timing.spans
      .filter((s) => s.kind === "tool")
      .map((s) => s.durationMs ?? 0);
    const elapsed =
      slow.length && flags.showDuration
        ? processDuration(slow.reduce((x, y) => Math.max(x, y), 0))
        : undefined;
    const last = rows.at(-1);
    return h(
      "div",
      { class: "auk-cws-summary" },
      h(
        "span",
        {},
        last?.kind === "tool"
          ? last.name
          : last?.kind === "message"
            ? last.text
            : row.status === "running"
              ? "思考中"
              : "思考结束",
      ),
      ...(flags.showToolCount ? [h("small", {}, "已加载 " + tools.length + " 次调用")] : []),
      ...(elapsed ? [h("small", {}, "最长单次 " + elapsed)] : []),
      ...(flags.showFailures && bad.length
        ? [h("small", { "data-state": "failed" }, bad.length + " 项异常或待核实")]
        : []),
    );
  }
  return processView(
    h,
    {
      ...projection,
      runId: row.runId,
      ...flags,
      variant: design.variant,
      showDetails: mode === "fine" && flags.showDetails,
      collapseSummaries: mode !== "fine" && flags.collapseSummaries,
    },
    opened,
    toggle,
    true,
  );
}
