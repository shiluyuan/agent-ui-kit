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
  expandWhileRunning?: boolean;
  collapseOnComplete?: boolean;
  respectManualToggle?: boolean;
  collapseSummaries?: boolean;
  showDuration?: boolean;
  showToolCount?: boolean;
  showFailures?: boolean;
  describeTool?: (tool: ProcessTool) => {
    name?: string;
    preview?: string;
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
export function processView<T>(
  h: Render<T>,
  p: ProcessProps,
  opened: Expansion,
  toggle: (key: string, value: boolean) => void,
) {
  const { state, runId } = p;
  const visible = (p.entries ?? [...state.entries.values()]).filter(
    (e) =>
      e.runId === runId &&
      (e.kind === "tool" ||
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
  const errors = tools.filter((t) => failed.has(t.status)).length;
  const key = JSON.stringify([state.sessionId, runId]);
  function glyph(kind: string) {
    const d =
      kind === "tool"
        ? "M13 7a5 5 0 0 1 6-4l-3 3 2 2 3-3a5 5 0 0 1-6 6L6 20a2 2 0 0 1-3-3l9-9Z"
        : "M10 4l2.5 6.5L19 13l-6.5 2.5L10 22l-2.5-6.5L1 13l6.5-2.5ZM19 1v6M16 4h6";
    return h(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 13,
        height: 13,
        fill: "none",
        stroke: "currentColor",
        "aria-hidden": true,
        class: "auk-trace-icon",
      },
      h("path", { d }),
    );
  }
  function disclosure(
    id: string,
    label: string,
    auto: boolean,
    content: () => T[],
    tail: T[] = [],
    phase = "",
    icon = "group",
  ) {
    const k = JSON.stringify([
      key,
      id,
      p.respectManualToggle === false ? phase : "",
    ]);
    const open = opened.get(k) ?? auto;
    return h(
      "div",
      { class: "auk-trace-item", key: id },
      h(
        "button",
        {
          type: "button",
          class: "auk-trace-trigger",
          "aria-expanded": open,
          onClick: () => toggle(k, !open),
        },
        icon === "group"
          ? h(
              "span",
              { "aria-hidden": true, class: "auk-trace-chevron" },
              open ? "⌄" : "›",
            )
          : glyph(icon),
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
        ready: "待执行",
        running: "执行中",
        succeeded: "已完成",
        failed: "失败",
        cancelled: "已取消",
        denied: "已拒绝",
        unknown: "状态未知",
      }[e.status];
      const tail: T[] = [];
      if (info?.preview)
        tail.push(
          h("span", { class: "auk-trace-preview" }, clip(info.preview, 160)),
        );
      if (time) tail.push(h("span", { class: "auk-trace-time" }, time));
      tail.push(
        h(
          "span",
          { "data-status": e.status, class: "auk-trace-state" },
          stateLabel,
        ),
      );
      const sections = [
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
      if (!sections.length)
        return h(
          "div",
          { key: e.key, class: "auk-trace-trigger" },
          glyph("tool"),
          h("span", { class: "auk-trace-title" }, name),
          ...tail,
        );
      return disclosure(e.key, name, false, () => sections, tail, "", "tool");
    });
  const children: T[] = [];
  if (!tools.length) {
    if (!visible.length && live && p.preparing)
      children.push(h("span", { role: "status" }, "正在准备回复"));
    else children.push(...rows());
  } else {
    const tail: T[] = [];
    if (p.showToolCount !== false)
      tail.push(h("span", {}, tools.length + " 次调用"));
    const elapsed =
      p.showDuration === false
        ? undefined
        : processDuration(timing?.durationMs);
    if (elapsed)
      tail.push(h("span", { class: "auk-trace-total" }, "总耗时 " + elapsed));
    if (errors && p.showFailures !== false)
      tail.push(h("span", { "data-status": "failed" }, errors + " 项异常"));
    if (timing?.truncated) tail.push(h("span", {}, "计时不完整"));
    children.push(
      disclosure(
        "process",
        "执行过程",
        live ? p.expandWhileRunning !== false : p.collapseOnComplete === false,
        rows,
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
      "aria-label": "执行记录",
    },
    ...children,
  );
}
