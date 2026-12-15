import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./draft.js";
import { acceptsMausFrame, projectMausObservation, type MausObservations } from "./maus-observations.js";
export type { MausObservations };

type Frame = Readonly<Record<string, unknown>>;
export interface MausContext {
  /** The host resolves the upstream thread, turn and bot to one authorized run. */
  runId: string;
  /** Opt into bounded runtime observations after authorizing this thread, bot and turn. */
  observations?: MausObservations;
  /** Some drivers omit itemId on a text delta. Supply the same ID as its final item. */
  messageId?: string;
  /** Only a host that recognizes the tool and authorizes its output supplies this flag. */
  publishCommandOutput?: boolean;
}

/** Converts the public chat, tool and explicitly authorized command-output subset of RuntimeEvent. */
export function projectMausEvent(
  frame: Frame,
  context: MausContext,
): DraftEvent[] {
  const gate = context.observations;
  if (gate && !acceptsMausFrame(frame, gate)) return [];
  const emit = (type: string, data: unknown) => [
    validatedDraft(context.runId, type, data),
  ];
  const item = typeof frame.itemId === "string" ? frame.itemId : undefined;
  const messageId = item ?? context.messageId;
  if (frame.type === "turn.completed") {
    const synthetic = frame.synthetic === true;
    if (!synthetic && typeof frame.ok !== "boolean") return [];
    // Driver stop evidence takes priority even when ACP reports ok=true.
    const status = frame.stopReason === "cancelled" || frame.stopReason === "interrupted"
      ? frame.stopReason
      : frame.ok === false ? "failed" : synthetic ? "interrupted" : "succeeded";
    return [
      ...(gate && !synthetic ? projectMausObservation(frame, context.runId, gate) : []),
      ...emit("run.status", { status }),
    ];
  }
  if (frame.synthetic === true) return [];
  switch (frame.type) {
    case "turn.started":
      return emit("run.started", {
        ...(typeof frame.provider === "string"
          ? { engine: frame.provider }
          : {}),
      });
    case "content.delta":
      if (
        frame.streamKind !== "assistant_text" ||
        !messageId ||
        typeof frame.delta !== "string"
      )
        return [];
      return emit("message.delta", {
        messageId,
        role: "assistant",
        text: frame.delta,
      });
    case "item.completed":
      if (
        frame.itemType === "assistant_text" &&
        messageId &&
        typeof frame.text === "string"
      ) {
        return emit("message.completed", {
          messageId,
          role: "assistant",
          text: frame.text,
        });
      }
      if (frame.itemType === "tool" && item && typeof frame.ok === "boolean") {
        return emit("tool.completed", {
          callId: item,
          status: frame.ok ? "succeeded" : "failed",
        });
      }
      return [];
    case "item.started":
      if (
        frame.itemType !== "tool" ||
        !item ||
        typeof frame.title !== "string" ||
        !frame.title
      )
        return [];
      return emit("tool.started", { callId: item, name: frame.title });
    case "item.output": {
      if (
        frame.itemType !== "tool" ||
        !item ||
        !context.publishCommandOutput ||
        typeof frame.text !== "string"
      )
        return [];
      let start = Math.max(0, frame.text.length - 65536);
      const code = frame.text.charCodeAt(start);
      if (start && code >= 0xdc00 && code <= 0xdfff) start++;
      return emit("terminal.output", {
        terminalId: item,
        callId: item,
        mode: frame.whole ? "snapshot" : "delta",
        text: frame.text.slice(start),
        truncated: start > 0,
      });
    }
    default:
      return gate ? projectMausObservation(frame, context.runId, gate) : [];
  }
}
