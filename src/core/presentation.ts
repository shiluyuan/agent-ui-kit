import type { ConversationState, Entry } from "./types.js";

export type Detail = "hidden" | "summary" | "detailed";
export interface Display {
  entries?: "all" | readonly Entry["kind"][];
  tools: Detail;
  reasoning: "hidden" | "collapsed" | "expanded";
  interactions: "inline" | "host";
  approvals: "inline" | "host";
  activities: Detail;
  tasks: Detail;
  subagents: Detail;
  diffs?: Detail;
  terminal?: Detail;
  inputReceipts?: "summary" | "hidden";
  artifacts: "hidden" | "link" | "card";
  usage: Detail;
  commentary?: "shown" | "hidden";
  extensions?: "all" | "hidden" | readonly string[];
  processGroups?: "separate" | "collapsed";
}

export type PresentationPreset = "compact" | "standard" | "detailed";
export interface PresentationOptions {
  preset?: PresentationPreset;
  display?: Partial<Display>;
}
const standard: Display = {
  entries: "all",
  tools: "summary",
  reasoning: "collapsed",
  interactions: "inline",
  approvals: "inline",
  activities: "summary",
  tasks: "summary",
  subagents: "summary",
  diffs: "hidden",
  terminal: "hidden",
  inputReceipts: "hidden",
  artifacts: "card",
  usage: "hidden",
  commentary: "shown",
  extensions: "all",
  processGroups: "separate",
};
const presets: Record<PresentationPreset, Display> = {
  standard,
  compact: {
    ...standard,
    tools: "hidden",
    reasoning: "hidden",
    activities: "hidden",
    subagents: "hidden",
    artifacts: "link",
    commentary: "hidden",
  },
  detailed: {
    ...standard,
    tools: "detailed",
    reasoning: "expanded",
    activities: "detailed",
    tasks: "detailed",
    subagents: "detailed",
    artifacts: "card",
    usage: "detailed",
    diffs: "detailed",
    terminal: "detailed",
    inputReceipts: "summary",
  },
};
export function resolveDisplay(
  options: PresentationOptions = {},
  inherited: Display = standard,
): Display {
  const base =
    options.preset && Object.hasOwn(presets, options.preset)
      ? presets[options.preset]
      : inherited;
  const overrides = Object.entries(options.display ?? {}).filter(
    ([, value]) => value !== undefined,
  );
  return { ...base, ...Object.fromEntries(overrides) };
}

type Prompt = Extract<Entry, { kind: "approval" | "interaction" }>;
const isPending = (e: Entry): e is Prompt =>
  (e.kind === "approval" || e.kind === "interaction") && e.status === "pending";

function visible(e: Entry, mode: Display, customExtensions: boolean): boolean {
  switch (e.kind) {
    case "message":
      return (
        e.phase !== "commentary" ||
        e.role !== "assistant" ||
        mode.commentary !== "hidden"
      );
    case "tool":
      return mode.tools !== "hidden";
    case "reasoning":
      return mode.reasoning !== "hidden";
    case "interaction":
      return mode.interactions !== "host";
    case "approval":
      return mode.approvals !== "host";
    case "activity":
      return mode.activities !== "hidden";
    case "artifact":
      return mode.artifacts !== "hidden";
    case "task":
      return mode.tasks !== "hidden";
    case "usage":
      return mode.usage !== "hidden";
    case "delegation":
      return mode.subagents !== "hidden";
    case "diff":
      return mode.diffs !== "hidden";
    case "terminal":
      return mode.terminal !== "hidden";
    case "input":
      return mode.inputReceipts === "summary";
    case "extension":
      return (
        mode.extensions !== "hidden" &&
        (!Array.isArray(mode.extensions) ||
          mode.extensions.includes(e.value.namespace)) &&
        (customExtensions || Boolean(e.value.fallback))
      );
  }
}
export type TimelineRow =
  | { kind: "entry"; key: string; entry: Entry }
  | { kind: "process"; key: string; runId: string | null; entries: Entry[] };

function groupEntries(entries: Entry[], mode: Display): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const entry of entries) {
    if (
      mode.processGroups === "collapsed" &&
      ((entry.kind === "reasoning" && entry.status !== "streaming") ||
        entry.kind === "tool")
    ) {
      const last = rows.at(-1);
      if (last?.kind === "process" && last.runId === entry.runId)
        last.entries.push(entry);
      else
        rows.push({
          kind: "process",
          key: "process:" + entry.key,
          runId: entry.runId,
          entries: [entry],
        });
    } else rows.push({ kind: "entry", key: entry.key, entry });
  }
  return rows;
}

export interface TimelineOptions extends PresentationOptions {
  /** Last N standalone entries; anchored tasks and actionable prompts stay accessible. */
  limit?: number;
  /** Preserve an expanded page when newer entries arrive. */
  fromKey?: string;
  /** The host can render registered extensions without a text fallback. */
  customExtensions?: boolean;
}
export function selectTimeline(
  state: ConversationState,
  options: TimelineOptions = {},
  inherited?: Display,
) {
  const display = resolveDisplay(options, inherited);
  const inbox: Prompt[] = [];
  const entries: Entry[] = [];
  const messages = new Set<string>();
  for (const e of state.entries.values()) {
    if (
      isPending(e) &&
      (e.kind === "approval" ? display.approvals : display.interactions) ===
        "host"
    )
      inbox.push(e);
    if (!visible(e, display, options.customExtensions === true)) continue;
    if (
      Array.isArray(display.entries) &&
      !display.entries.includes(e.kind) &&
      !isPending(e)
    )
      continue;
    if (
      display.subagents === "hidden" &&
      e.runId &&
      state.runs.get(e.runId)?.meta.parentRunId &&
      e.kind !== "task" &&
      !isPending(e)
    )
      continue;
    entries.push(e);
    if (e.kind === "message") messages.add(JSON.stringify([e.runId, e.id]));
  }

  const anchors = new Map<string, Entry[]>();
  const standalone = entries.filter((e) => {
    if (e.kind !== "task" || !e.value.originMessageId) return true;
    const origin = JSON.stringify([
      e.value.originRunId,
      e.value.originMessageId,
    ]);
    const key = messages.has(origin)
      ? origin
      : JSON.stringify([null, e.value.originMessageId]);
    if (!messages.has(key)) return true;
    const group = anchors.get(key) ?? [];
    group.push(e);
    anchors.set(key, group);
    return false;
  });
  const limit = options.limit;
  const tailStart =
    limit !== undefined && Number.isSafeInteger(limit) && limit > 0
      ? Math.max(0, standalone.length - limit)
      : 0;
  const anchor = options.fromKey ? standalone.findIndex(e => e.key === options.fromKey) : -1;
  const start = anchor < 0 ? tailStart : Math.min(tailStart, anchor);
  const previousPageKey = start > 0 && limit ? standalone[Math.max(0, start - limit)].key : undefined;
  const page: Entry[] = [];
  let hasEarlier = false;
  for (const [index, e] of standalone.entries()) {
    if (index < start && !isPending(e)) {
      hasEarlier = true;
      continue;
    }
    page.push(e);
    if (e.kind === "message") {
      const children = anchors.get(JSON.stringify([e.runId, e.id]));
      if (children) for (const child of children) page.push(child);
    }
  }
  return { display, rows: groupEntries(page, display), inbox, hasEarlier, previousPageKey };
}
