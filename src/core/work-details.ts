import { workTimeline, type WorkTiming } from "./work-timeline.js";
import { workGraphView, type WorkGraph } from "./work-graph.js";
/** Pass only information the current viewer is authorized to see. */
export interface WorkSource {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly canOpen?: boolean;
  readonly canRemove?: boolean;
}

export type WorkStatus =
  | "queued" | "running" | "waiting" | "paused" | "retrying"
  | "succeeded" | "failed" | "cancelled";

export interface WorkStep {
  readonly id: string;
  readonly title: string;
  readonly status: WorkStatus;
  readonly detail?: string;
  readonly owner?: string;
  readonly durationMs?: number;
  /** Latest attempt in UTC (Date.toISOString). Missing stamps remain untimed. */
  readonly startedAt?: string;
  /** Contiguous steps with the same group are summarized together. */
  readonly group?: string;
  readonly attempt?: number;
  readonly evidence?: readonly { label: string; text: string }[];
  readonly canRetry?: boolean;
  readonly dependsOn?: readonly string[];
}

export interface WorkDetailsProps {
  sources?: readonly WorkSource[];
  steps?: readonly WorkStep[];
  /** Initial disclosure states. Change the component key for a new job. */
  sourcesOpen?: boolean;
  stepsOpen?: boolean;
  /** Offer a dependency view when all stages are known. */
  showDependencies?: boolean;
  /** Opt in to the time view. The host supplies its own clock for active steps. */
  showTimeline?: boolean;
  nowMs?: number;
  timeZone?: string;
  retryLabel?: string;
  /** Open a selected step in a newly mounted inspector. Never opens a source. */
  initialStepId?: string;
  sourceTitle?: string;
  stepTitle?: string;
  lang?: "zh" | "zh-CN" | "en";
  onOpenSource?: (id: string) => void;
  onRemoveSource?: (id: string) => void;
  onRetryStep?: (id: string) => void;
}

const zh = {
  sources: "任务来源", steps: "执行步骤", open: "查看原文", remove: "移除", retry: "重试",
  queued: "排队中", running: "执行中", waiting: "等待中", paused: "已暂停", retrying: "重试中",
  succeeded: "已完成", failed: "失败", cancelled: "已取消", unknown: "状态未知",
  attempt: (n: number) => "第 " + n + " 次",
};
const en: typeof zh = {
  sources: "Sources", steps: "Steps", open: "Open source", remove: "Remove", retry: "Retry",
  queued: "Queued", running: "Running", waiting: "Waiting", paused: "Paused", retrying: "Retrying",
  succeeded: "Completed", failed: "Failed", cancelled: "Cancelled", unknown: "Unknown status",
  attempt: n => "Attempt " + n,
};

function elapsed(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return;
  if (ms < 1000) return Math.floor(ms) + " ms";
  if (ms < 60000) return Math.floor(ms / 100) / 10 + " s";
  const sec = Math.floor(ms / 1000);
  if (sec < 3600) return Math.floor(sec / 60) + " min " + (sec % 60) + " s";
  return Math.floor(sec / 3600) + " h " + (Math.floor(sec / 60) % 60) + " min";
}

interface Action {
  type: "open" | "remove" | "retry";
  label: string;
  run: () => void;
}

export interface WorkRow {
  id: string;
  title: string;
  status?: WorkStatus;
  selected?: boolean;
  stateLabel?: string;
  caption?: string;
  duration?: string;
  timing?: WorkTiming;
  detail?: string;
  evidence?: WorkStep["evidence"];
  actions: Action[];
}

interface Group {
  name?: string;
  summary?: string;
  rows: WorkRow[];
}

export interface WorkSection {
  id: "sources" | "steps";
  heading: string;
  summary: string;
  initialOpen: boolean;
  groups: Group[];
  graph?: WorkGraph;
  timeline?: { rows: WorkRow[]; name: string; list: string; caption: string };
}

function count(rows: readonly { status?: WorkStatus }[], labels: typeof zh) {
  const totals = new Map<WorkStatus, number>();
  for (const { status } of rows) {
    if (status) totals.set(status, (totals.get(status) ?? 0) + 1);
  }
  const completed = (totals.get("succeeded") ?? 0) + "/" + rows.length;
  const alerts: WorkStatus[] = ["failed", "waiting", "paused", "retrying", "cancelled"];
  return [labels.succeeded + " " + completed, ...alerts
    .filter(s => totals.has(s))
    .map(s => labels[s] + " " + totals.get(s))].join(" · ");
}

/** Build from the latest host snapshot. No status inference from timings or private tool data. */
export function workDetailsView(props: WorkDetailsProps): WorkSection[] {
  const { sources, steps, onOpenSource, onRemoveSource, onRetryStep } = props;
  const labels = props.lang === "en" ? en : zh;
  const sections: WorkSection[] = [];
  if (sources?.length) {
    const rows = sources.map(({ id, label, text, canOpen, canRemove }) => {
      const actions: Action[] = [];
      if (onOpenSource && canOpen !== false)
        actions.push({ type: "open", label: labels.open, run: () => onOpenSource(id) });
      if (onRemoveSource && canRemove !== false)
        actions.push({ type: "remove", label: labels.remove, run: () => onRemoveSource(id) });
      return { id, title: label, detail: text, actions };
    });
    sections.push({
      id: "sources", heading: props.sourceTitle?.trim() || labels.sources,
      initialOpen: !!props.sourcesOpen, summary: String(rows.length), groups: [{ rows }],
    });
  }

  if (steps?.length) {
    const groups: Group[] = [];
    for (const step of steps) {
      const { id, owner, attempt, status, durationMs, detail, title } = step;
      const name = step.group?.trim() || undefined;
      if (!groups.length || groups.at(-1)?.name !== name) groups.push({ name, rows: [] });
      const actions: Action[] = [];
      if (onRetryStep && status === "failed" && step.canRetry !== false)
        actions.push({ type: "retry", label: props.retryLabel?.trim() || labels.retry, run: () => onRetryStep(id) });
      const attemptLabel = attempt && attempt > 1 && Number.isSafeInteger(attempt)
        ? labels.attempt(attempt) : undefined;
      groups.at(-1)!.rows.push({
        id, title, status, ...(id === props.initialStepId && { selected: true }), stateLabel: labels[status] ?? labels.unknown,
        caption: [owner, attemptLabel].filter(Boolean).join(" · "),
        duration: status === "running" && props.showTimeline && step.startedAt ? undefined : elapsed(durationMs), detail, actions, evidence: step.evidence,
      });
    }
    for (const group of groups) if (group.name) group.summary = count(group.rows, labels);
    const rows = groups.flatMap(group => group.rows);
    const english = props.lang === "en";
    let clock: Intl.DateTimeFormat | undefined;
    if (props.showTimeline && props.timeZone && steps.length <= 48) {
      try {
        clock = new Intl.DateTimeFormat("en-GB", {timeZone: props.timeZone, timeStyle: "medium", hourCycle: "h23"});
      } catch { /* Unknown zones retain the UTC projection. */ }
    }
    const zone = clock?.resolvedOptions().timeZone ?? "UTC";
    const timed = props.showTimeline ? workTimeline(steps, rows, props.nowMs, clock) : [];
    for (const row of timed) {
      const t = row.timing!;
      if (t.live) {
        row.duration = elapsed(props.nowMs! - Date.parse(t.start));
        rows.find(r => r.id === row.id)!.duration = row.duration;
      }
    }
    const timeline = timed.length ? {
      rows: timed, name: english ? "Timeline" : "时间线", list: english ? "List" : "步骤列表",
      caption: (english ? `Start time (${zone})` : `开始时间（${zone}）`) + " · " + timed.length + "/" + steps.length +
        (english ? " timed steps" : " 步有记录"),
    } : undefined;
    const graph = props.showDependencies && steps.length <= 48
      ? workGraphView(steps, rows, english)
      : undefined;
    sections.push({
      ...(graph && { graph }), ...(timeline && { timeline }),
      id: "steps", heading: props.stepTitle?.trim() || labels.steps,
      initialOpen: props.stepsOpen !== false || steps.some(s => s.id === props.initialStepId), summary: count(steps, labels), groups,
    });
  }
  return sections;
}

/** Small, stable projection for a conversation. Only public labels are copied.
 * Count all steps, but leave notes, tool results and evidence for the inspector.
 */
export function workProgressView(steps: readonly WorkStep[], lang: WorkDetailsProps["lang"] = "zh") {
  const labels = lang === "en" ? en : zh;
  let done = 0;
  let failed = 0;
  const buckets: number[][] = [[], [], [], []];
  let last = -1;
  for (let i = 0; i < steps.length; i++) {
    const status = steps[i].status;
    if (status === "succeeded") { done++; last = i; continue; }
    if (status === "failed") failed++;
    const priority = status === "failed" ? 0 :
      status === "running" || status === "retrying" ? 1 :
      status === "paused" || status === "waiting" ? 2 : 3;
    if (buckets[priority].length < 3) buckets[priority].push(i);
  }
  const picked = buckets.flat().slice(0, 3);
  if (last !== -1 && picked.length < 3) picked.push(last);
  const rows = picked.sort((a, b) => a - b).map(i => {
    const { id, title, status, owner, durationMs } = steps[i];
    return { id, title, status, owner, duration: elapsed(durationMs), state: labels[status] ?? labels.unknown };
  });
  return { done, failed, total: steps.length, rows };
}
