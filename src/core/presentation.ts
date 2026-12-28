import { identity } from "./entry-reducer.js";
import { timelineIndex, type TimelineIndex } from "./timeline-index.js";
import { pendingEntries, type ConversationState, type Entry } from "./types.js";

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
  processGroups?: "separate" | "collapsed" | "adaptive";
  /** Add public process timestamps without changing event collection. */
  processTime?: "hidden" | "shown";
}

export type PresentationPreset =
  | "compact"
  | "standard"
  | "detailed"
  | "professional";

/** Shared defaults for hosts that render their own message and process cards. */
export function processVisibility(preset: PresentationPreset = "standard") {
  const level: PresentationPreset =
    preset === "compact" || preset === "detailed" || preset === "professional"
      ? preset
      : "standard";
  return {
    level,
    showProcess: level !== "compact",
    expanded: level === "detailed" || level === "professional",
    diagnostics: level === "professional",
  } as const;
}

/** The first recorded event time, not an estimate of execution duration. */
export function processClock(entry: Pick<Entry, "createdAt">): string | undefined {
  const ms = Date.parse(entry.createdAt);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(11) : undefined;
}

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
const detailed: Display = {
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
  detailed,
  professional: { ...detailed, processTime: "shown" },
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
      return e.visibility === "public-summary" && mode.reasoning !== "hidden";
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
    case "prompt":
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
/** Read only actionable prompts routed out of the conversation. */
export function selectInbox(
  state: ConversationState,
  options: PresentationOptions = {},
  inherited?: Display,
) {
  const display = resolveDisplay(options, inherited);
  return pendingEntries(state).filter(e =>
    (e.kind === "approval" ? display.approvals : display.interactions) === "host");
}

export type TimelineRow =
  | { kind: "entry"; key: string; entry: Entry }
  | { kind: "process"; key: string; runId: string | null; entries: Entry[] };

function groupEntries(entries: Entry[], mode: Display): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const entry of entries) {
    if (
      (mode.processGroups === "adaptive" &&
        (entry.kind === "tool" || entry.kind === "reasoning" ||
          entry.kind === "activity" || entry.kind === "delegation" ||
          (entry.kind === "message" && entry.role === "assistant" && entry.phase === "commentary"))) ||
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
function buildIndex(
  state: ConversationState,
  display: Display,
  custom: boolean,
  signature: string,
): TimelineIndex {
  const keys: string[] = [], pinned: number[] = [], inbox: string[] = [];
  const children = new Map<string, string[]>();
  function included(e: Entry) {
    if (!visible(e, display, custom)) return false;
    if (isPending(e)) return true;
    if (Array.isArray(display.entries) && !display.entries.includes(e.kind)) return false;
    return !(display.subagents === "hidden" && e.runId && e.kind !== "task" &&
      state.runs.get(e.runId)?.meta.parentRunId);
  }
  function message(runId: string | null, id: string) {
    const origin = state.entries.get(identity("message", runId, id));
    return origin?.kind === "message" && included(origin) ? origin.key : undefined;
  }
  for (const e of state.entries.values()) {
    if (isPending(e) &&
        (e.kind === "approval" ? display.approvals : display.interactions) === "host")
      inbox.push(e.key);
    if (!included(e)) continue;
    if (e.kind === "task" && e.value.originMessageId) {
      // The origin may follow its task, or be a session-scoped message.
      const id = e.value.originMessageId;
      const key = message(e.value.originRunId ?? null, id) ?? message(null, id);
      if (key) {
        const group = children.get(key) ?? [];
        group.push(e.key);
        children.set(key, group);
        continue;
      }
    }
    if (isPending(e)) pinned.push(keys.length);
    keys.push(e.key);
  }
  return { signature, keys, pinned, inbox, children };
}

export function selectTimeline(
  state: ConversationState,
  options: TimelineOptions = {},
  inherited?: Display,
) {
  const display = resolveDisplay(options, inherited);
  const custom = options.customExtensions === true;
  const signature = JSON.stringify([display, custom]);
  const { keys, pinned, inbox, children } = timelineIndex(state, signature,
    () => buildIndex(state, display, custom, signature));
  const limit = options.limit;
  const tailStart =
    limit !== undefined && Number.isSafeInteger(limit) && limit > 0
      ? Math.max(0, keys.length - limit)
      : 0;
  const anchor = options.fromKey ? keys.indexOf(options.fromKey) : -1;
  const start = anchor < 0 ? tailStart : Math.min(tailStart, anchor);
  const previousPageKey = start > 0 && limit ? keys[Math.max(0, start - limit)] : undefined;
  const page: Entry[] = [];
  for (const index of pinned) {
    if (index >= start) break;
    page.push(state.entries.get(keys[index])!);
  }
  const hasEarlier = page.length < start;
  for (let i = start; i < keys.length; i++) {
    const key = keys[i];
    page.push(state.entries.get(key)!);
    const group = children.get(key);
    if (group) for (const child of group) page.push(state.entries.get(child)!);
  }
  return {
    display, rows: groupEntries(page, display),
    inbox: inbox.map(key => state.entries.get(key) as Prompt),
    hasEarlier, previousPageKey,
  };
}
