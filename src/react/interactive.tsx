"use client";
import { useState, type FormEvent } from "react";
import { checkAnswers, type Entry, type Payload } from "../core/index.js";
import { requestCardKey } from "../core/actions.js";
import { useSettings } from "./theme.js";
import {
  useAction,
  type Actions,
  type AttachmentRef,
  type Capabilities,
} from "./actions.js";
export interface Controls {
  sessionId: string;
  actions?: Actions;
  capabilities?: Capabilities;
}
type ApprovalProps = Controls & {
  entry: Extract<Entry, { kind: "approval" }>;
};

export function Approval(props: ApprovalProps) {
  return (
    <ApprovalForm key={requestCardKey(props.sessionId, props.entry)} {...props} />
  );
}

function ApprovalForm({ entry, ...c }: ApprovalProps) {
  const { labels } = useSettings(),
    action = useAction();
  return (
    <section
      className="auk-card"
      aria-label={labels.approve}
      data-kind="approval"
    >
      <strong>{entry.request.title}</strong>
      {entry.status === "pending" ? (
        <div className="auk-options">
          {entry.request.options.map((o) => (
            <button
              type="button"
              key={o.id}
              disabled={
                action.busy ||
                !c.capabilities?.resolveApproval ||
                !c.actions?.resolveApproval
              }
              onClick={() =>
                action.perform(o.id, (id) =>
                  c.actions!.resolveApproval!({
                    sessionId: c.sessionId,
                    runId: entry.runId,
                    requestId: entry.id,
                    optionId: o.id,
                    clientRequestId: id,
                    continuation: entry.request.continuation,
                  }),
                )
              }
            >
              {o.label}
            </button>
          ))}
        </div>
      ) : (
        <p role="status">
          {entry.request.options.find((o) => o.id === entry.optionId)?.label ??
            entry.reason ??
            entry.status}
        </p>
      )}
      {entry.status === "pending" && action.status === "accepted" && (
        <small role="status">{labels.pending}</small>
      )}
      {entry.status === "pending" && action.error && (
        <span role="alert">{action.error}</span>
      )}
    </section>
  );
}
type InteractionProps = Controls & {
  entry: Extract<Entry, { kind: "interaction" }>;
};

export function Interaction(props: InteractionProps) {
  return (
    <InteractionForm key={requestCardKey(props.sessionId, props.entry)} {...props} />
  );
}

function InteractionForm({ entry, ...c }: InteractionProps) {
  const { labels } = useSettings(),
    action = useAction();
  const [answers, set] = useState<Payload<"interaction.answered">["answers"]>(
    {},
  );
  const [invalid, setInvalid] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    if (
      !c.capabilities?.answer ||
      !c.actions?.answer ||
      entry.status !== "pending"
    )
      return;
    try {
      checkAnswers(entry.request, answers);
    } catch (err) {
      setInvalid(String(err));
      return;
    }
    setInvalid("");
    void action.perform(JSON.stringify(answers), (id) =>
      c.actions!.answer!({
        sessionId: c.sessionId,
        runId: entry.runId,
        requestId: entry.id,
        clientRequestId: id,
        answers,
        continuation: entry.request.continuation,
      }),
    );
  }
  return (
    <form
      className="auk-card"
      data-kind="interaction"
      onSubmit={submit}
      aria-label={entry.request.title}
    >
      <strong>{entry.request.title}</strong>
      {entry.status === "pending" ? (
        <>
          <fieldset
            disabled={
              action.busy || !c.capabilities?.answer || !c.actions?.answer
            }
          >
            {entry.request.questions.map((q) => (
              <fieldset key={q.id}>
                <legend>{q.prompt}</legend>
                {q.kind === "text" ? (
                  <textarea
                    aria-label={q.prompt}
                    required={q.required}
                    value={String(answers[q.id] ?? "")}
                    onChange={(e) =>
                      set({ ...answers, [q.id]: e.target.value })
                    }
                  />
                ) : (
                  q.options?.map((o) => {
                    const current = answers[q.id];
                    return (
                      <label key={o.id}>
                        <input
                          type={q.kind === "multiple" ? "checkbox" : "radio"}
                          name={entry.key + q.id}
                          checked={
                            Array.isArray(current)
                              ? current.includes(o.id)
                              : current === o.id
                          }
                          onChange={(e) =>
                            set({
                              ...answers,
                              [q.id]:
                                q.kind === "multiple"
                                  ? e.target.checked
                                    ? [
                                        ...(Array.isArray(current)
                                          ? current
                                          : []),
                                        o.id,
                                      ]
                                    : (Array.isArray(current)
                                        ? current
                                        : []
                                      ).filter((x) => x !== o.id)
                                  : o.id,
                            })
                          }
                        />
                        {o.label}
                      </label>
                    );
                  })
                )}
              </fieldset>
            ))}
            <button type="submit">{labels.answer}</button>
          </fieldset>
          {action.status === "accepted" && (
            <small role="status">{labels.pending}</small>
          )}
        </>
      ) : (
        <p>
          {entry.answers
            ? JSON.stringify(entry.answers)
            : (entry.reason ?? entry.status)}
        </p>
      )}
      {entry.status === "pending" && (invalid || action.error) && (
        <span role="alert">{invalid || action.error}</span>
      )}
    </form>
  );
}
export type ComposerProps = Controls & {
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
    [value, set] = useState("");
  const target = c.steerTarget;
  const enabled = target
    ? Boolean(c.actions?.steer && c.capabilities?.steer)
    : Boolean(c.actions?.send && c.capabilities?.send);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if ((!text && !attachments.length) || !enabled || pick.busy) return;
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
      set((cur) => (cur.trim() === text ? "" : cur));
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
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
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
    action = useAction();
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
      {action.error && <span role="alert">{action.error}</span>}
    </>
  );
}
