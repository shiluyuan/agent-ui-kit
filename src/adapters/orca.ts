import { validatedDraft } from "./kernel.js";
import type { DraftEvent } from "../core/types.js";

export interface OrcaToolBlock {
  type: "tool-call";
  name: string;
  callId?: string;
  state?: "running" | "completed" | "failed";
  endedAs?: "interrupted" | "unverifiable";
}
/** Project an authorized structured native-chat call when its lifecycle changes.
 * Commit one terminal event per call, after pairing any authorized result in the same row. */
export function projectOrcaTool(
  block: OrcaToolBlock,
  context: { runId: string; publicInput?: unknown; publicOutput?: unknown },
): DraftEvent[] {
  if (
    block.type !== "tool-call" ||
    !block.callId ||
    (!block.state && !block.endedAs)
  )
    return [];
  const identity = { callId: block.callId, name: block.name };
  if (!block.endedAs && block.state === "running") {
    return [
      validatedDraft(context.runId, "tool.started", {
        ...identity,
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
          ...identity,
          status,
          ...(context.publicOutput === undefined
            ? {}
            : { output: context.publicOutput }),
        }),
      ]
    : [];
}
