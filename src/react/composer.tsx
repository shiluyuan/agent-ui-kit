"use client";
import { useRef, useState, type FormEvent } from "react";
import { useAction, type AttachmentRef } from "./actions.js";
import type { Controls } from "./interactive.js";
import { useSettings } from "./theme.js";

export type ComposerDraft = {
  sessionId: string;
  steerTarget?: { runId: string; expectedTurnId: string };
  text: string;
};
export type ComposerProps = Controls & {
  /** Seed each new session or steering turn. The host owns draft storage. */
  initialText?: string;
  onDraftChange?: (draft: ComposerDraft) => void;
  runId?: string;
  placeholder?: string;
  steerTarget?: { runId: string; expectedTurnId: string };
};
export function Composer(c: ComposerProps) {
  return (
    <ComposerForm
      key={JSON.stringify([
        c.sessionId,
        c.steerTarget?.runId,
        c.steerTarget?.expectedTurnId,
      ])}
      {...c}
    />
  );
}
function ComposerForm(c: ComposerProps) {
  const { labels } = useSettings(),
    send = useAction(),
    pick = useAction(),
    [attachments, setAttachments] = useState<readonly AttachmentRef[]>([]),
    [value, set] = useState(c.initialText ?? "");
  const revision = useRef(0);
  const composing = useRef(false);
  function update(text: string) {
    revision.current++;
    set(text);
    c.onDraftChange?.({
      sessionId: c.sessionId,
      ...(c.steerTarget ? { steerTarget: { ...c.steerTarget } } : {}),
      text,
    });
  }
  const target = c.steerTarget;
  const enabled = target
    ? Boolean(c.actions?.steer && c.capabilities?.steer)
    : Boolean(c.actions?.send && c.capabilities?.send);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if ((!text && !attachments.length) || !enabled || composing.current || send.busy || pick.busy) return;
    const current = revision.current;
    const sent = await send.perform(
      JSON.stringify([
        c.sessionId,
        target?.runId,
        target?.expectedTurnId,
        attachments.map((a) => a.resourceId),
        text,
      ]),
      (id) => {
        const request = { sessionId: c.sessionId, text, clientRequestId: id };
        return target
          ? c.actions!.steer!({ ...request, ...target })
          : c.actions!.send!({
              ...request,
              ...(attachments.length ? { attachments } : {}),
            });
      },
      false,
    );
    if (sent) {
      if (current === revision.current && !composing.current) update("");
      setAttachments((a) => a.filter((item) => !attachments.includes(item)));
    }
  }
  return (
    <form className="auk-composer" onSubmit={submit}>
      {attachments.length > 0 && (
        <ul>
          {attachments.map((a) => (
            <li key={a.resourceId}>
              {a.label}{" "}
              <button
                type="button"
                aria-label={labels.removeAttachment + " " + a.label}
                disabled={send.busy}
                onClick={() =>
                  setAttachments((previous) =>
                    previous.filter((x) => x.resourceId !== a.resourceId),
                  )
                }
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        aria-label={labels.input}
        placeholder={c.placeholder ?? labels.input}
        value={value}
        disabled={!enabled}
        onChange={(e) => update(e.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || composing.current ||
              e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          e.preventDefault();
          if (!e.repeat) e.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="auk-options">
        {!target &&
          enabled &&
          c.actions?.pickAttachments &&
          c.capabilities?.pickAttachments && (
            <button
              type="button"
              disabled={pick.busy || send.busy}
              onClick={() =>
                pick.perform(
                  c.sessionId,
                  async () => {
                    const chosen = await c.actions!.pickAttachments!({
                      sessionId: c.sessionId,
                    });
                    if (
                      chosen.some(
                        (a) => !a.resourceId?.trim() || !a.label?.trim(),
                      )
                    )
                      throw Error("Invalid resource reference");
                    setAttachments((previous) =>
                      Array.from(
                        new Map(
                          [...previous, ...chosen].map((a) => [
                            a.resourceId,
                            a,
                          ]),
                        ).values(),
                      ),
                    );
                  },
                  false,
                )
              }
            >
              {labels.attach}
            </button>
          )}
        {pick.error && <span role="alert">{pick.error}</span>}
        {c.runId && c.actions?.cancel && c.capabilities?.cancel && (
          <CancelButton key={c.runId} {...c} runId={c.runId} />
        )}
        {enabled && (
          <button
            className="auk-primary"
            disabled={
              send.busy || pick.busy || (!value.trim() && !attachments.length)
            }
          >
            {target ? labels.steer : labels.send}
          </button>
        )}
      </div>
      {send.error && <span role="alert">{send.error}</span>}
    </form>
  );
}
function CancelButton(c: Controls & { runId: string }) {
  const { labels } = useSettings(),
    action = useAction(c.receiptTimeoutMs);
  return (
    <>
      <button
        type="button"
        disabled={action.busy}
        onClick={() =>
          action.perform(c.runId, (id) =>
            c.actions!.cancel!({
              sessionId: c.sessionId,
              runId: c.runId,
              clientRequestId: id,
            }),
          )
        }
      >
        {labels.stop}
      </button>
      {action.status === "unconfirmed" && (
        <span role="alert">{labels.unconfirmed}</span>
      )}
      {action.error && <span role="alert">{action.error}</span>}
    </>
  );
}
