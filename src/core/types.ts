import type { Definitions as D, EventType } from "./generated/types.js";
export type { EventType };
export type Payload<T extends EventType> = D[T];
export type ContentPart = D["part"];
export interface Envelope {
  readonly version: 1;
  readonly id: string;
  readonly sequence: number;
  readonly sessionId: string;
  readonly runId: string | null;
  readonly createdAt: string;
}
export type AgentEvent<T extends EventType = EventType> = T extends EventType
  ? Envelope & { readonly type: T; readonly data: D[T] }
  : never;
export type DraftEvent<T extends EventType = EventType> = T extends EventType
  ? Pick<Envelope, "runId"> & { type: T; data: D[T] }
  : never;
export type RunStatus = D["run.status"]["status"];
export interface Run {
  id: string;
  status: RunStatus;
  meta: D["run.started"];
  pendingToolCallIds?: readonly string[];
  error?: string;
  code?: string;
  capabilities?: D["run.capabilities"];
  options?: D["run.options"];
}
export type Content = (
  { kind: "message" } | { kind: "reasoning"; visibility?: "public-summary" }
) & {
  text: string;
  status: "streaming" | "complete" | "interrupted";
  role: "user" | "assistant" | "system";
  parts?: D["message.completed"]["parts"];
  phase?: D["message.completed"]["phase"];
};
export type Tool = {
  kind: "tool";
  name: string;
  /** A progress observation may precede the first named tool frame. */
  namePending?: true;
  status: "preparing" | "ready" | "running" | D["tool.completed"]["status"];
  partial: string;
  input?: unknown;
  output?: unknown;
  progress?: D["tool.progress"];
  error?: string;
  contentRef?: string;
};
export type Approval = {
  kind: "approval";
  request: D["approval.requested"];
  status: "pending" | "resolved" | "expired";
  optionId?: string;
  reason?: string;
};
export type Interaction = {
  kind: "interaction";
  request: D["interaction.requested"];
  status: "pending" | "answered" | "expired";
  answers?: D["answers"];
  reason?: string;
};
export type Body =
  | Content
  | Tool
  | Approval
  | Interaction
  | {
      kind: "activity";
      value: D["activity.snapshot"];
      /** Original state of a plan settled implicitly by run closure. */
      settledFrom?: "queued" | "running";
    }
  | { kind: "task"; value: D["task.linked"] }
  | { kind: "artifact"; value: D["artifact.saved"] }
  | { kind: "delegation"; value: D["delegation.observed"] }
  | { kind: "input"; value: D["input.receipt"] }
  | { kind: "prompt"; value: D["prompt.injection"] }
  | { kind: "diff"; value: D["diff.updated"] }
  | { kind: "terminal"; value: D["terminal.output"] }
  | { kind: "usage"; value: D["usage.observed"] }
  | { kind: "extension"; value: D["extension.published"] };
export type Entry = Body & {
  key: string;
  id: string;
  runId: string | null;
  createdAt: string;
};
export interface ConversationState {
  readonly sessionId: string;
  readonly sequence: number;
  readonly entries: ReadonlyMap<string, Entry>;
  readonly runs: ReadonlyMap<string, Run>;
  readonly seen: ReadonlyMap<string, string>;
  readonly seenLimit?: number;
  readonly seenBytes?: number;
}
export class ProtocolError extends Error {}
export class ResyncRequired extends ProtocolError {}
export function createConversation(sessionId: string): ConversationState {
  if (!sessionId.trim()) throw new ProtocolError("Missing sessionId");
  return {
    sessionId,
    sequence: 0,
    runs: new Map(),
    entries: new Map(),
    seen: new Map(),
    seenBytes: 0,
  };
}
export const isClosed = (s?: RunStatus) =>
  !!s &&
  [
    "succeeded",
    "failed",
    "cancelled",
    "interrupted",
    "paused",
    "ended",
  ].includes(s);
export { pendingEntries } from "./timeline-index.js";
