import type { DraftEvent } from "../core/types.js";
import { validatedDraft } from "./kernel.js";

type Frame = Readonly<Record<string, unknown>>;
export interface MausContext {
  /** The host resolves the upstream thread, turn and bot to one authorized run. */
  runId: string;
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
  const emit = (type: string, data: unknown) => [
    validatedDraft(context.runId, type, data),
  ];
  const item = typeof frame.itemId === "string" ? frame.itemId : undefined;
  const messageId = item ?? context.messageId;
  if (frame.synthetic === true) {
    if (frame.type !== "turn.completed") return [];
    return emit("run.status", {
      status: frame.ok === false ? "failed" : "interrupted",
    });
  }
  switch (frame.type) {
    case "turn.started":
      return emit("run.started", {
        ...(typeof frame.provider === "string"
          ? { engine: frame.provider }
          : {}),
      });
    case "turn.completed":
      if (typeof frame.ok !== "boolean") return [];
      // ACP can acknowledge a stopped turn with ok=true.
      if (frame.stopReason === "cancelled") return emit("run.status", { status: "cancelled" });
      return emit("run.status", { status: frame.ok ? "succeeded" : "failed" });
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
      return [];
  }
}
