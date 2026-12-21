"use client";
import { draftSyncView, type DraftSyncIndicatorProps } from "../core/draft-view.js";

export type { DraftSyncIndicatorProps } from "../core/draft-view.js";

export function DraftSyncIndicator(props: DraftSyncIndicatorProps) {
  const { message, action } = draftSyncView(props);
  return (
    <span className="auk-draft-sync" data-status={props.status}>
      <span role="status">{message}</span>
      {action && <button type="button" onClick={() => action.run()}>{action.label}</button>}
    </span>
  );
}
