"use client";
import { useState, type FormEvent } from "react";
import { checkAnswers, type Entry, type Payload } from "../core/index.js";
import { useSettings } from "./theme.js";
import { useAction, type Actions, type Capabilities } from "./actions.js";
export interface Controls {
  sessionId: string;
  actions?: Actions;
  capabilities?: Capabilities;
}
export function Approval({
  entry,
  ...c
}: Controls & { entry: Extract<Entry, { kind: "approval" }> }) {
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
      {action.error && <span role="alert">{action.error}</span>}
    </section>
  );
}
export function Interaction({
  entry,
  ...c
}: Controls & { entry: Extract<Entry, { kind: "interaction" }> }) {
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
      {(invalid || action.error) && (
        <span role="alert">{invalid || action.error}</span>
      )}
    </form>
  );
}
export function Composer(
  c: Controls & { runId?: string; placeholder?: string },
) {
  const { labels } = useSettings(),
    send = useAction(),
    [value, set] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    const text = value.trim();
    if (!text || !c.actions?.send || !c.capabilities?.send) return;
    if (
      await send.perform(
        text,
        (id) =>
          c.actions!.send!({
            sessionId: c.sessionId,
            text,
            clientRequestId: id,
          }),
        false,
      )
    )
      set((cur) => (cur.trim() === text ? "" : cur));
  }
  return (
    <form className="auk-composer" onSubmit={submit}>
      <textarea
        aria-label={labels.input}
        placeholder={c.placeholder ?? labels.input}
        value={value}
        disabled={!c.capabilities?.send || !c.actions?.send}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="auk-options">
        {c.runId && c.actions?.cancel && c.capabilities?.cancel && (
          <CancelButton key={c.runId} {...c} runId={c.runId} />
        )}
        {c.capabilities?.send && c.actions?.send && (
          <button className="auk-primary" disabled={send.busy || !value.trim()}>
            {labels.send}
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
