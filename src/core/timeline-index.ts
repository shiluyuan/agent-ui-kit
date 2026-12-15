import type { ConversationState, Entry } from "./types.js";

// Only keys are shared across immutable snapshots. An older view must never
// retain a newer message body or keep the entire previous state alive.
export interface TimelineIndex {
  signature: string;
  keys: string[];
  pinned: number[];
  inbox: string[];
  children: Map<string, string[]>;
}
type Prompt = Extract<Entry, { kind: "approval" | "interaction" }>;
const requests = new WeakMap<ConversationState, string[]>();

export function pendingEntries(state: ConversationState): Prompt[] {
  let keys = requests.get(state);
  if (!keys) {
    keys = [];
    for (const e of state.entries.values()) {
      if ((e.kind === "approval" || e.kind === "interaction") && e.status === "pending")
        keys.push(e.key);
    }
    requests.set(state, keys);
  }
  return keys.map(key => state.entries.get(key) as Prompt);
}

const indexes = new WeakMap<ConversationState, TimelineIndex>();

export function timelineIndex(
  state: ConversationState,
  signature: string,
  build: () => TimelineIndex,
) {
  const index = indexes.get(state);
  if (index?.signature === signature) return index;
  const next = build();
  indexes.set(state, next);
  return next;
}

export function reuseTimelineIndex(from: ConversationState, to: ConversationState) {
  const index = indexes.get(from);
  if (index) indexes.set(to, index);
  const pending = requests.get(from);
  if (pending) requests.set(to, pending);
}
