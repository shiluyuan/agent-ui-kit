"use client";
import { useState, type FormEvent } from "react";
import { checkAnswers, type Entry, type Payload } from "../core/index.js";
import { answerRows } from "../core/answer-rows.js";
import { requestCardKey } from "../core/actions.js";
import { useSettings } from "./theme.js";
import {
  useAction,
  type Actions,
  type Capabilities,
} from "./actions.js";
export { Composer, type ComposerDraft, type ComposerProps } from "./composer.js";

export interface Controls {
  sessionId: string;
  actions?: Actions;
  capabilities?: Capabilities;
  /** Deadline for approval, answer and cancel receipts, including transport. */
  receiptTimeoutMs?: number;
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
    action = useAction(c.receiptTimeoutMs);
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
                !action.canSubmit(o.id) ||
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
      {entry.status === "pending" && action.status === "unconfirmed" && (
        <span role="alert">{labels.unconfirmed}</span>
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
    action = useAction(c.receiptTimeoutMs);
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
              action.busy || action.status === "unconfirmed" ||
              !c.capabilities?.answer || !c.actions?.answer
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
          {action.status === "unconfirmed" && (
            <>
              <span role="alert">{labels.unconfirmed}</span>
              <button type="submit" disabled={!c.capabilities?.answer || !c.actions?.answer}>
                {labels.retry}
              </button>
            </>
          )}
          {action.status === "accepted" && (
            <small role="status">{labels.pending}</small>
          )}
        </>
      ) : (
        entry.answers ? answerRows(entry).map(({ id, prompt, answer }) => (
          <div key={id} className="auk-answer-row">
            <strong>{prompt}</strong>{" "}<span>{answer}</span>
          </div>
        )) : <p>{entry.reason ?? entry.status}</p>
      )}
      {entry.status === "pending" && (invalid || action.error) && (
        <span role="alert">{invalid || action.error}</span>
      )}
    </form>
  );
}
