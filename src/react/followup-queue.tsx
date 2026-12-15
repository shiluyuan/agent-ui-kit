"use client";
import { useSyncExternalStore } from "react";
import { followupQueueView, type FollowupQueueProps } from "../core/followup-view.js";

export type { FollowupQueueProps } from "../core/followup-view.js";

export function FollowupQueue({ queue, labels }: FollowupQueueProps) {
  const state = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const { title, noItems, controls, rows, message, editor, edit } =
    followupQueueView(queue, state, labels);
  const buttons = (actions: typeof controls) => actions.length > 0 && (
    <div className="auk-followup-actions">
      {actions.map(({ action, label, disabled, run }) => (
        <button type="button" key={action} data-action={action} disabled={disabled} onClick={run}>
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <section className="auk-followups" aria-label={title} data-status={state.status}>
      <header><strong>{title} ({rows.length})</strong>{buttons(controls)}</header>
      <small role="status">{message}</small>
      {editor && (
        <div>
          <textarea aria-label={edit} value={editor.text} disabled={editor.disabled}
            onChange={(e) => queue.changeDraft(e.currentTarget.value)} />
          {buttons(editor.actions)}
        </div>
      )}
      {!rows.length ? <small>{noItems}</small> : (
        <ol>
          {rows.map(({ item, note, actions }) => (
            <li key={item.id}>
              <div>{item.text}</div>
              {item.attachments?.map((a, i) => <small key={i}>{a.label}</small>)}
              {note && <small>{note}</small>}
              {buttons(actions)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
