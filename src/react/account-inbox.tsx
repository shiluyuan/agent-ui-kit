"use client";
import { useSyncExternalStore } from "react";
import type { AccountInboxProps } from "../core/account-inbox.js";
import { Approval, Interaction } from "./interactive.js";

export type { AccountInboxProps } from "../core/account-inbox.js";
export function AccountInbox({ inbox, receiptTimeoutMs }: AccountInboxProps) {
  const view = useSyncExternalStore(inbox.subscribe, inbox.getSnapshot, inbox.getSnapshot);
  return (
    <div>
      {view.items.map(({ key, sessionId, origin, executionEpoch, entry, actions, capabilities }) => {
        const card = { sessionId, receiptTimeoutMs, actions, capabilities };
        return (
          <div key={key}>
            <small>{[origin, sessionId, entry.runId, executionEpoch].filter(Boolean).join(" · ")}</small>
            {entry.kind === "approval" ? (
              <Approval {...card} entry={entry} />
            ) : (
              <Interaction {...card} entry={entry} />
            )}
          </div>
        );
      })}
    </div>
  );
}
