"use client";
import { useEffect, useMemo, useState } from "react";
import {
  createConversation,
  watchConversation,
  type EventSourceAdapter,
  type LiveState,
} from "../core/index.js";
export * from "./theme.js";
export * from "./actions.js";
export * from "./interactive.js";
export { useComposerDraft } from "./composer-draft.js";
export * from "./conversation.js";
export function useConversation({
  sessionId,
  source,
}: {
  sessionId: string;
  source: EventSourceAdapter;
}): LiveState {
  const initial = useMemo<LiveState>(
    () => ({ state: createConversation(sessionId), connection: "connecting" }),
    [sessionId, source],
  );
  const [snapshot, setSnapshot] = useState({ owner: initial, value: initial });
  useEffect(
    () =>
      watchConversation(sessionId, source, (value) =>
        setSnapshot({ owner: initial, value }),
      ),
    [sessionId, source, initial],
  );
  return snapshot.owner === initial ? snapshot.value : initial;
}
export * from "./run-options.js";
export * from "./extensions.js";
export * from "./shell.js";
export * from "./message.js";
export * from "./artifact-comparison.js";
export * from "./tool-cards.js";
export * from "./activity.js";
export * from "./agent-presence.js";
export * from "./followup-queue.js";
export * from "./prompt-injection.js";
export * from "./account-inbox.js";
export * from "./agent-panel.js";
export * from "./work-details.js";
export * from "./decisions.js";
export { processVisibility } from "../core/presentation.js";
export * from "./capabilities.js";
export * from "./single-agent.js";
export * from "./typography.js";

export * from "./process.js";
export * from "./data-workspace.js";
export * from "./draft-indicator.js";
export * from "./session-workspace.js";
export * from "./coding-surface.js";
export * from "./activity-stream.js";
export * from "./surface.js";
export * from "./content-part.js";
