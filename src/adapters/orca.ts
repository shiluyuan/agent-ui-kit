import { validatedDraft } from "./draft.js";
import { identity } from "../core/entry-reducer.js";
import { assertFullHistory } from "../core/history-window.js";
import { canonical } from "../core/validation.js";
import {
  isClosed, ProtocolError, type ConversationState, type DraftEvent, type Payload,
} from "../core/types.js";

export interface OrcaToolBlock {
  type: "tool-call";
  name: string;
  callId?: string;
  state?: "running" | "completed" | "failed";
  endedAs?: "interrupted" | "unverifiable";
}
interface OrcaContext {
  runId: string;
  publicInput?: unknown;
  publicOutput?: unknown;
}
export interface OrcaRowContext extends OrcaContext {
  /** Latest committed state for this authorized session, including prior rows. */
  state: ConversationState;
  /** Resolved by the host when Orca's Diff item ID differs from the original call ID. */
  linkedCallId?: string;
  /** Only a host-approved diff. Raw block inputs, paths and outputs stay private. */
  publicDiff?: Omit<Payload<"diff.updated">, "callId">;
}

function toolDraft(block: OrcaToolBlock, context: OrcaContext): DraftEvent[] {
  if (
    block.type !== "tool-call" ||
    !block.callId ||
    (!block.state && !block.endedAs)
  )
    return [];
  const call = { callId: block.callId, name: block.name };
  if (!block.endedAs && block.state === "running") {
    return [
      validatedDraft(context.runId, "tool.started", {
        ...call,
        ...(context.publicInput === undefined
          ? {}
          : { input: context.publicInput }),
      }),
    ];
  }
  const status = block.endedAs
    ? "unknown"
    : block.state === "completed"
      ? "succeeded"
      : block.state === "failed"
        ? "failed"
        : undefined;
  return status
    ? [
        validatedDraft(context.runId, "tool.completed", {
          ...call,
          status,
          ...(context.publicOutput === undefined
            ? {}
            : { output: context.publicOutput }),
        }),
      ]
    : [];
}

/** Supply state to process successive observations of the same native row.
 * Without state the host remains responsible for committing each lifecycle change once. */
export function projectOrcaTool(
  block: OrcaToolBlock,
  context: OrcaContext | OrcaRowContext,
): DraftEvent[] {
  return "state" in context ? projectOrcaRow(block, context) : toolDraft(block, context);
}

const namespace = "orca.native-chat";
const kind = "tool-evidence";
type Evidence = "diff" | "unverifiable" | "interrupted" | "succeeded" | "failed";

/** Evidence can refine an unknown outcome without reopening the call or the run. */
export function selectOrcaEvidence(state: ConversationState, runId: string, callId: string) {
  const key = identity("extension", runId, JSON.stringify([namespace, kind, callId]));
  const entry = state.entries.get(key);
  if (entry?.kind !== "extension") return;
  const { outcome, output } = entry.value.payload;
  if (outcome !== "diff" && outcome !== "unverifiable" && outcome !== "interrupted" &&
      outcome !== "succeeded" && outcome !== "failed")
    throw new ProtocolError("Invalid Orca tool evidence");
  return { outcome: outcome as Evidence, output, revision: entry.value.revision };
}

function checkDetail(before: unknown, next: unknown) {
  if (next !== undefined && (before === undefined || canonical(next) !== canonical(before)))
    throw new ProtocolError("Conflicting Orca tool details");
}

/** Project one authorized Orca structured row inside the host journal transaction.
 * Diff replaces an apply_patch row. It proves the row stopped, not that the edit succeeded. */
export function projectOrcaRow(block: OrcaToolBlock, context: OrcaRowContext): DraftEvent[] {
  if (block.type !== "tool-call" || !block.callId) return [];
  const { state, runId, publicDiff } = context;
  assertFullHistory(state);
  if (block.endedAs && block.state && block.state !== "failed")
    throw new ProtocolError("Conflicting Orca tool state");
  const diff = block.name === "Diff" && !block.state && !block.endedAs;
  if (!diff && (context.linkedCallId !== undefined || publicDiff !== undefined))
    throw new ProtocolError("Expected Orca Diff row");
  const callId = context.linkedCallId ?? block.callId;
  const entry = state.entries.get(identity("tool", runId, callId));
  const tool = entry?.kind === "tool" ? entry : undefined;
  if (diff && !tool) return [];
  if (tool && tool.name !== (diff ? "apply_patch" : block.name))
    throw new ProtocolError("Orca tool identity changed");

  const closed = isClosed(state.runs.get(runId)?.status);
  const drafts: DraftEvent[] = [];
  if (diff && publicDiff) {
    const data = { ...publicDiff, callId };
    const prior = state.entries.get(identity("diff", runId, data.changeId));
    if (prior?.kind === "diff" && prior.value.callId !== callId)
      throw new ProtocolError("Orca diff identity changed");
    if (prior?.kind !== "diff" || canonical(prior.value) !== canonical(data)) {
      if (closed) throw new ProtocolError("New Orca diff after closure");
      drafts.push(validatedDraft(runId, "diff.updated", data));
    }
  }

  const [event] = diff
    ? [validatedDraft(runId, "tool.completed", { callId, name: tool!.name, status: "unknown" })]
    : toolDraft(block, context);
  if (!event) return drafts;
  if (event.type === "tool.started") {
    if (tool && !["preparing", "ready"].includes(tool.status)) {
      checkDetail(tool.input, context.publicInput);
      return drafts;
    }
    if (closed) throw new ProtocolError("New Orca tool after closure");
    return [event];
  }
  if (event.type !== "tool.completed") return drafts;

  const settled = tool && !["preparing", "ready", "running"].includes(tool.status);
  if (!settled) {
    if (closed) throw new ProtocolError("New Orca tool after closure");
    drafts.push(event);
    if (event.data.status !== "unknown") return drafts;
  } else if (tool.status !== "unknown") {
    if ((event.data.status !== "unknown" && event.data.status !== tool.status) ||
        block.endedAs === "interrupted")
      throw new ProtocolError("Conflicting Orca tool outcome");
    checkDetail(tool.output, event.data.output);
    return drafts;
  }

  const outcome: Evidence = diff ? "diff" : block.endedAs ??
    (event.data.status === "succeeded" ? "succeeded" : "failed");
  const previous = selectOrcaEvidence(state, runId, callId);
  if (previous) {
    if (previous.outcome === outcome) {
      checkDetail(previous.output, event.data.output);
      return drafts;
    }
    if (outcome === "diff" || (outcome === "unverifiable" && previous.outcome !== "diff"))
      return drafts;
    if (previous.outcome !== "diff" && previous.outcome !== "unverifiable")
      throw new ProtocolError("Conflicting Orca tool evidence");
  }
  const output = event.data.output === undefined ? previous?.output : event.data.output;
  drafts.push(validatedDraft(runId, "extension.published", {
    namespace, kind, entityId: callId, revision: (previous?.revision ?? 0) + 1,
    payload: { outcome, ...(output !== undefined && { output }) },
  }));
  return drafts;
}
