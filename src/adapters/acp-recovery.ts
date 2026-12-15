import {
  type AgentEvent,
  type ConversationCheckpoint,
  ProtocolError,
  applyEvents,
  canonical,
  createCheckpoint,
  createConversation,
  parseAgentEvent,
  restoreCheckpoint,
} from "../core/index.js";
import { digestBytes, maxRecent, maxBytes } from "../core/history-window.js";
import type { KernelFact } from "./kernel.js";

/** Only supply affected, closed runs from the authenticated host's version registry. */
export interface LegacyAcpSource {
  executionId: string;
  epoch: string;
  runId: string;
  facts: readonly KernelFact[];
}
type ToolFrame = AgentEvent<
  "tool.input.ready" | "tool.started" | "tool.completed"
>;
type Note = {
  runId: string;
  callId: string;
  sequence: number;
  kind: "display-title" | "late-input" | "repeated-end";
};
type Repair = { kind: Note["kind"]; frame?: ToolFrame };
const conflict = (): never => {
  throw new ProtocolError("Unverified legacy ACP history");
};

function verifySource(sessionId: string, source: LegacyAcpSource) {
  const { facts, runId, executionId, epoch } = source;
  if (
    !runId?.trim() ||
    !executionId?.trim() ||
    !epoch?.trim() ||
    facts[0]?.type !== "execution.prepared" ||
    facts[0].data.backend !== "acp-v1" ||
    facts.at(-1)?.type !== "run.closed"
  )
    conflict();
  const { cleanup, outcome } = facts.at(-1)!.data;
  if (
    cleanup !== "confirmed" &&
    !(cleanup === "unconfirmed" && outcome === "interrupted")
  )
    conflict();
  const proof: string[] = [];
  for (const [i, fact] of facts.entries()) {
    if (
      fact.eventVersion !== 1 ||
      fact.executionId !== executionId ||
      fact.epoch !== epoch ||
      fact.sessionId !== sessionId ||
      fact.runId !== runId ||
      fact.scope !== "run" ||
      fact.runtimeSequence !== String(i + 1) ||
      (i > 0 && fact.type === "execution.prepared") ||
      (i < facts.length - 1 && fact.type === "run.closed")
    )
      conflict();
    if (fact.type.startsWith("tool.")) {
      if (
        !["tool.input.ready", "tool.started", "tool.completed"].includes(
          fact.type,
        )
      )
        conflict();
      proof.push(canonical([fact.type, fact.data]));
    }
  }
  return {
    proof,
    offset: 0,
    closed: false,
    outcome,
    calls: new Map<string, { name: string; started: boolean; end?: string }>(),
  };
}

function repairTool(
  track: ReturnType<typeof verifySource>,
  frame: ToolFrame,
): Repair | undefined {
  // Public tools must be a byte-equivalent JSON projection of the retained private facts.
  if (track.proof[track.offset++] !== canonical([frame.type, frame.data]))
    conflict();
  const { callId, name } = frame.data;
  if (!name) return conflict();
  const call = track.calls.get(callId) ?? { name, started: false };
  track.calls.set(callId, call);
  if (frame.type === "tool.completed") {
    const normalized = { ...frame, data: { ...frame.data, name: call.name } };
    const end = canonical(normalized.data);
    if (call.end) {
      if (end !== call.end) conflict();
      return { kind: "repeated-end" };
    }
    call.end = end;
    if (name !== call.name) return { kind: "display-title", frame: normalized };
  } else {
    if (call.end) conflict();
    if (frame.type === "tool.input.ready" && call.started)
      return { kind: "late-input" };
    if (frame.type === "tool.started") {
      if (call.started) conflict();
      call.started = true;
    }
    if (call.name !== name) return conflict();
  }
}

/**
 * Read-only snapshot for closed ACP v1 runs affected by the old title-as-name projection.
 * Never changes the journal or executes actions. Later inputs remain in the original deduplication window only.
 */
export function recoverLegacyAcpCheckpoint(
  sessionId: string,
  events: readonly unknown[],
  sources: readonly LegacyAcpSource[],
): { checkpoint: ConversationCheckpoint; observations: Note[] } {
  const tracks = new Map<string, ReturnType<typeof verifySource>>();
  for (const source of sources) {
    if (tracks.has(source.runId)) conflict();
    tracks.set(source.runId, verifySource(sessionId, source));
  }
  const observations: Note[] = [];
  const original = new Map<string, AgentEvent>();
  const corrected: AgentEvent[] = [];
  let previous = 0;
  for (const raw of events) {
    const frame = parseAgentEvent(raw);
    if (
      frame.sessionId !== sessionId ||
      frame.sequence !== previous + 1 ||
      original.has(frame.id)
    )
      conflict();
    previous = frame.sequence;
    original.set(frame.id, frame);
    const track = frame.runId && tracks.get(frame.runId);
    if (track) {
      if (track.closed) conflict();
      if (frame.type === "run.status" && frame.data.status === track.outcome)
        track.closed = true;
    }
    if (!track || !frame.type.startsWith("tool.")) {
      corrected.push(frame);
      continue;
    }
    const tool = frame as ToolFrame;
    const repair = repairTool(track, tool);
    if (!repair) {
      corrected.push(frame);
      continue;
    }
    observations.push({
      runId: frame.runId!,
      callId: tool.data.callId,
      sequence: frame.sequence,
      kind: repair.kind,
    });
    if (repair.frame) corrected.push(repair.frame);
  }
  for (const track of tracks.values()) {
    if (
      !track.closed ||
      track.offset !== track.proof.length ||
      !track.calls.size ||
      [...track.calls.values()].some((call) => !call.end)
    )
      conflict();
  }
  const state = applyEvents(createConversation(sessionId), corrected);
  for (const source of sources) {
    const run = state.runs.get(source.runId);
    if (
      !run ||
      run.status !== source.facts.at(-1)?.data.outcome ||
      !["succeeded", "failed", "interrupted", "cancelled"].includes(run.status)
    )
      conflict();
  }
  // Keep the duplicate window in original event identities, including omitted observations.
  // Never feed a normalized frame to a client as if it were the original event.
  const snapshot = createCheckpoint({ ...state, sequence: previous });
  snapshot.recent = [];
  let bytes = 0;
  for (const frame of Array.from(original.values())
    .slice(-maxRecent)
    .reverse()) {
    bytes += digestBytes(canonical(frame));
    if (bytes > maxBytes) break;
    snapshot.recent.unshift(frame);
  }
  restoreCheckpoint(sessionId, snapshot);
  return { checkpoint: snapshot, observations };
}
