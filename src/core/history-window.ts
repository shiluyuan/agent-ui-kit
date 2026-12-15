import { ResyncRequired, type ConversationState } from "./types.js";

export const maxRecent = 256;
export const maxBytes = 256 * 1024;
const encoder = new TextEncoder();
export const digestBytes = (digest: string) =>
  encoder.encode(digest).byteLength;

// Keep the marker through immutable spreads and structuredClone. Partial views
// must not be checkpointed, indexed again or used for general replay.
export const partialHistory = "partialHistory";
export function assertFullHistory(state: ConversationState) {
  if (partialHistory in state)
    throw new ResyncRequired("A history page is not a full conversation");
}
