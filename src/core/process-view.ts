import { processActivity, mirroredStep, type WorkActivityStatus } from "./activity-stream.js";
import { settleWorkActivity } from "./activity-lifecycle.js";
import { traceIcon } from "./trace-icons.js";
import { isClosed, type Entry, type ConversationState } from "./types.js";
import type { Render } from "./decision-views.js";

export interface ProcessTiming {
  sessionId: string;
  runId: string;
  durationMs: number | null;
  spans: readonly {
    kind: "tool" | "reasoning";
    id: string;
    durationMs: number | null;
  }[];
  truncated?: boolean;
}
export type ProcessTool = Extract<Entry, { kind: "tool" }>;
/** Only values explicitly returned by a trusted formatter are displayed. */
export interface ProcessOptions {
  /** Compact uses an icon and short tool durations. */
  variant?: "standard" | "compact";
  /** Public host-supplied context. Only shown inside the tool group. */
  notice?: string;
  /** Host-restored selection on a completed run. Omit for normal automatic folding. */
  initialDisclosure?: { process?: boolean; summaries?: readonly string[] };
  expandWhileRunning?: boolean;
  collapseOnComplete?: boolean;
  respectManualToggle?: boolean;
  collapseSummaries?: boolean;
  showDuration?: boolean;
  showPreviews?: boolean;
  showDetails?: boolean;
  showToolCount?: boolean;
  showFailures?: boolean;
  describeTool?: (tool: ProcessTool) => {
    name?: string;
    preview?: string;
    previewTruncated?: boolean;
    arguments?: string;
    result?: string;
  };
}
export interface ProcessProps extends ProcessOptions {
  state: ConversationState;
  runId: string | null;
  /** Supply a contiguous timeline group or omit to render a single run. */
  entries?: readonly Entry[];
  timing?: ProcessTiming;
  preparing?: boolean;
}
type Expansion = ReadonlyMap<string, boolean>;
export function processDuration(ms: number | null | undefined) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return undefined;
  return ms < 1000
    ? Math.round(ms) + " ms"
    : (ms / 1000).toFixed(1).replace(/\.0$/, "") + " 秒";
}
const clip = (text: string, n: number) =>
  text.length <= n ? text : text.slice(0, n) + "…";
const failed = new Set(["failed", "denied", "interrupted"]);
const activityLabels: Record<WorkActivityStatus, string> = {
  pending: "待执行", running: "执行中", succeeded: "已完成", failed: "失败", denied: "已拒绝",
  unknown: "结果未知", blocked: "等待处理", cancelled: "已取消", interrupted: "已中断",
  skipped: "已跳过", ended: "已结束",
};

export function processView<T>(
  h: Render<T>,
  p: ProcessProps,
  opened: Expansion,
  toggle: (key: string, value: boolean) => void,
  // A history row already owns the process disclosure and tool count.
  embedded = false,
) {
  const { state, runId } = p;
  const visible = (p.entries ?? [...state.entries.values()]).filter(
    (e) =>
      e.runId === runId &&
      (e.kind === "tool" || e.kind === "activity" || e.kind === "delegation" ||
        (e.kind === "reasoning" &&
          e.visibility === "public-summary" &&
          e.text.trim()) ||
        (e.kind === "message" &&
          e.role === "assistant" &&
          e.phase === "commentary" &&
          e.text.trim())),
  );
  const status = runId ? state.runs.get(runId)?.status : undefined;
  const live = !isClosed(status);
  const timing =
    p.timing?.sessionId === state.sessionId && p.timing.runId === runId
      ? p.timing
      : undefined;
  const clocks = new Map(
    timing?.spans.map((s) => [s.kind + ":" + s.id, s.durationMs]),
  );
  const tools = visible.filter((e): e is ProcessTool => e.kind === "tool");
  const waiting = runId
    ? (state.runs.get(runId)?.pendingToolCallIds ?? [])
    : [];
  const activities = new Map(visible.flatMap(e =>
    e.kind === "activity" || e.kind === "delegation"
      ? [[e.key, settleWorkActivity(processActivity(e), status)] as const]
      : []));
  const errors = tools.filter((t) => failed.has(t.status)).length +
    [...activities.values()].filter(item => failed.has(item.status)).length;
  const key = JSON.stringify([state.sessionId, runId]);
  const compact = p.variant === "compact";
  function glyph(kind: string, open = false) {
    if (kind === "tool") return traceIcon(h, "Wrench");
    if (kind === "reasoning" && (!compact || !open))
      return traceIcon(h, "Sparkles");
    return traceIcon(h, open ? "ChevronDown" : "ChevronRight");
  }
  function disclosure(
    id: string,
    label: string,
    auto: boolean,
    content: () => T[],
    tail: T[] = [],
    phase = "",
    icon = "group",
    summaryId = "",
  ) {
    const k = JSON.stringify([
      key,
      id,
      p.respectManualToggle === false ? phase : "",
    ]);
    const restored = !live && p.initialDisclosure;
    const initial =
      restored && id === "process"
        ? restored.process
        : restored &&
            icon === "reasoning" &&
            restored.summaries?.includes(summaryId)
          ? true
          : undefined;
    const open = opened.get(k) ?? initial ?? auto;
    return h(
      "div",
      { class: "auk-trace-item", "data-part": icon, key: id },
      h(
        "button",
        {
          type: "button",
          class: "auk-trace-trigger",
          "aria-expanded": open,
          onClick: () => toggle(k, !open),
        },
        glyph(icon, open),
        h("span", { class: "auk-trace-title" }, label),
        ...tail,
      ),
      ...(open ? content() : []),
    );
  }
  const rows = () =>
    visible.map((e) => {
      const time =
        p.showDuration === false
          ? undefined
          : processDuration(clocks.get(e.kind + ":" + e.id));
      if (e.kind === "reasoning") {
        const streaming = e.status === "streaming" && live;
        const label = streaming
          ? "思考中…"
          : e.status === "interrupted"
            ? "思考已中断"
            : time
              ? "思考了 " + time
              : "已思考";
        return disclosure(
          e.key,
          label,
          streaming || p.collapseSummaries === false,
          () => [h("div", { class: "auk-trace-detail" }, e.text)],
          [],
          e.status,
          "reasoning",
          e.id,
        );
      }
      const item = activities.get(e.key);
      if (item) {
        const name = item.kind === "delegation" && item.title === "delegation" ? "子任务" : item.title;
        const steps = p.showDetails !== false && !mirroredStep(item) ? item.steps : undefined;
        return h(
          "div", { key: e.key, "data-part": item.kind },
          h("div", { class: "auk-trace-trigger" },
            h("span", { class: "auk-trace-title" }, name),
            ...(item.target ? [h("span", {}, item.target)] : []),
            h("span", { "data-status": item.status, class: "auk-trace-state" }, activityLabels[item.status])),
          ...(steps?.length ? [h("ol", { class: "auk-trace-detail" }, ...steps.map((step, index) =>
            h("li", { key: index, "data-status": step.status }, step.label + " · " + activityLabels[step.status])))] : []),
        );
      }
      if (e.kind !== "tool")
        return h(
          "p",
          { key: e.key, class: "auk-trace-note" },
          e.kind === "message" ? e.text : "",
        );
      const info = p.describeTool?.(e);
      const name = info?.name || e.name;
      const stateLabel = {
        preparing: "准备中",
        ready: waiting.includes(e.id) ? "等待操作" : "待执行",
        running: "执行中",
        succeeded: "已完成",
        failed: "失败",
        cancelled: "已取消",
        denied: "已拒绝",
        unknown: "状态未知",
      }[e.status];
      const tail: T[] = [];
      if (p.showPreviews !== false && info?.preview)
        tail.push(
          h(
            "span",
            { class: "auk-trace-preview" },
            clip(info.preview, 160),
            ...(compact && (info.previewTruncated || info.preview.length > 160)
              ? ["（截断）"]
              : []),
          ),
        );
      if (time)
        tail.push(
          h(
            "span",
            { class: "auk-trace-time" },
            compact ? time.replace(" 秒", "s") : time,
          ),
        );
      tail.push(
        h(
          "span",
          { "data-status": e.status, class: "auk-trace-state" },
          ...(compact && e.status === "succeeded"
            ? [
                traceIcon(h, "Check"),
                h("span", { class: "auk-trace-sr" }, stateLabel),
              ]
            : [stateLabel]),
        ),
      );
      const sections = () =>
        [
          ["参数", info?.arguments],
          ["结果", info?.result],
        ].flatMap(([title, text]) =>
          text
            ? [
                h(
                  "div",
                  { class: "auk-trace-detail", key: title },
                  title!,
                  h("pre", {}, clip(text, 8000)),
                ),
              ]
            : [],
        );
      if (p.showDetails === false || (!info?.arguments && !info?.result))
        return h(
          "div",
          { key: e.key, class: "auk-trace-trigger" },
          glyph("tool"),
          h("span", { class: "auk-trace-title" }, name),
          ...tail,
        );
      return disclosure(e.key, name, false, sections, tail, "", "tool");
    });
  const children: T[] = [];
  if ((!tools.length && !activities.size) || embedded) {
    if (!visible.length && live && p.preparing)
      children.push(h("span", { role: "status" }, "正在准备回复"));
    else children.push(...rows());
  } else {
    const tail: T[] = [];
    if (p.showToolCount !== false && tools.length)
      tail.push(h("span", {}, tools.length + " 次调用"));
    if (activities.size) tail.push(h("span", {}, activities.size + " 项活动"));
    const elapsed =
      p.showDuration === false
        ? undefined
        : processDuration(timing?.durationMs);
    if (elapsed)
      tail.push(h("span", { class: "auk-trace-total" }, "总耗时 " + elapsed));
    if (waiting.length)
      tail.push(
        h("span", { "data-status": "ready" }, waiting.length + " 项等待操作"),
      );
    if (errors && p.showFailures !== false)
      tail.push(h("span", { "data-status": "failed" }, errors + " 项异常"));
    if (timing?.truncated) tail.push(h("span", {}, "计时不完整"));
    children.push(
      disclosure(
        "process",
        "执行过程",
        waiting.length > 0 ||
          (live
            ? p.expandWhileRunning !== false
            : p.collapseOnComplete === false),
        () => [
          ...(p.notice?.trim()
            ? [
                h(
                  "div",
                  { class: "auk-trace-notice" },
                  traceIcon(h, "Diamond"),
                  p.notice,
                ),
              ]
            : []),
          ...rows(),
        ],
        tail,
        live ? "active" : "closed",
      ),
    );
  }
  return h(
    "section",
    {
      class: "auk-trace",
      "data-run-id": runId ?? "",
      "data-trace": p.variant ?? "standard",
      "aria-label": "执行记录",
    },
    ...children,
  );
}
