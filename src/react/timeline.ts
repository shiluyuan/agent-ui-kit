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
  const [anchor, setAnchor] = useState<{ sessionId: string; pageSize?: number; key: string }>();
  const view = selectTimeline(state, {
    ...options, limit: pageSize,
    fromKey: anchor?.sessionId === state.sessionId && anchor.pageSize === pageSize ? anchor.key : undefined,
  }, display);
  return {
    ...view,
    showEarlier() {
      if (view.previousPageKey) setAnchor({ sessionId: state.sessionId, pageSize, key: view.previousPageKey });
    },
  };
}
