"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AccountInboxItem, AccountInboxProps } from "../core/account-inbox.js";
import { useAction } from "./actions.js";
import { Approval, Interaction } from "./interactive.js";
import { useSettings } from "./theme.js";

export type { AccountInboxProps } from "../core/account-inbox.js";
function Request({ item, receiptTimeoutMs }: { item: AccountInboxItem; receiptTimeoutMs?: number }) {
  // While mounted, keep the original form and its submission controller intact.
  const [recovering] = useState(() => !!item.recover(receiptTimeoutMs));
  const { entry, sessionId, actions, capabilities } = item;
  const { labels } = useSettings();
  const action = useAction(receiptTimeoutMs);
  const pending = recovering && item.recover(receiptTimeoutMs);
  const delay = pending && pending.remainingMs;
  const [, wake] = useState(0);
  useEffect(() => {
    if (!delay) return;
    const timer = setTimeout(() => wake(n => n + 1), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  if (pending) return (
    <section className="auk-card" data-kind={entry.kind}>
      <strong>{entry.request.title}</strong>
      <p>{pending.summary}</p>
      {delay || action.busy ? <small role="status">{labels.pending}</small> : <>
        <span role="alert">{action.error || labels.unconfirmed}</span>
        <button type="button" onClick={() => action.perform(item.key, pending.retry)}>{labels.retry}</button>
      </>}
    </section>
  );
  const card = { sessionId, receiptTimeoutMs, actions, capabilities };
  return entry.kind === "approval"
    ? <Approval {...card} entry={entry} />
    : <Interaction {...card} entry={entry} />;
}

export function AccountInbox({ inbox, receiptTimeoutMs }: AccountInboxProps) {
  const view = useSyncExternalStore(inbox.subscribe, inbox.getSnapshot, inbox.getSnapshot);
  return (
    <div>
      {view.items.map(item => (
        <div key={item.key}>
          <small>{[item.origin, item.sessionId, item.entry.runId, item.executionEpoch].filter(Boolean).join(" · ")}</small>
          <Request item={item} receiptTimeoutMs={receiptTimeoutMs} />
        </div>
      ))}
    </div>
  );
}
