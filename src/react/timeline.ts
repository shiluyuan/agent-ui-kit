import { useState } from "react";
import {
  selectTimeline,
  type ConversationState,
  type Display,
  type TimelineOptions,
} from "../core/index.js";

export function usePagedTimeline(
  state: ConversationState,
  options: TimelineOptions,
  display: Display,
  pageSize?: number,
) {
  const [window, setWindow] = useState({
    sessionId: state.sessionId,
    extra: 0,
  });
  const page =
    pageSize !== undefined && Number.isSafeInteger(pageSize) && pageSize > 0
      ? pageSize
      : Infinity;
  const limit =
    page + (window.sessionId === state.sessionId ? window.extra : 0);
  return {
    ...selectTimeline(state, { ...options, limit }, display),
    showEarlier: () => setWindow({ sessionId: state.sessionId, extra: limit }),
  };
}
