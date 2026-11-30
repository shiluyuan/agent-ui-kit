"use client";
import { type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  pendingEntries,
  type ConversationState,
  type Entry,
  type Connection,
} from "../core/index.js";
import { useSettings, type Display } from "./theme.js";
import { Approval, Interaction, type Controls } from "./interactive.js";
import { useAction } from "./actions.js";

const pretty = (v: unknown) =>
  typeof v === "string" ? v : JSON.stringify(v, null, 2);
export interface ConversationProps extends Omit<Controls, "sessionId"> {
  state: ConversationState;
  connection?: Connection;
  display?: Partial<Display>;
  renderEntry?: (entry: Entry) => ReactNode | undefined;
  renderToolOutput?: (entry: Extract<Entry, { kind: "tool" }>) => ReactNode;
  renderResource?: (part: {
    kind: "attachment" | "citation";
    label: string;
    resourceId: string;
  }) => ReactNode;
}
export function ToolCall({
  entry,
  detailed,
  renderOutput,
}: {
  entry: Extract<Entry, { kind: "tool" }>;
  detailed?: boolean;
  renderOutput?: ConversationProps["renderToolOutput"];
}) {
  const { labels } = useSettings();
  return (
    <details className="auk-process" open={detailed || undefined}>
      <summary>
        {entry.name}{" "}
        <small data-status={entry.status}>
          {entry.status === "unknown" ? labels.unknown : entry.status}
        </small>
      </summary>
      {entry.progress && (
        <p>
          {entry.progress.message}{" "}
          {entry.progress.total && entry.progress.completed !== undefined && (
            <progress
              max={entry.progress.total}
              value={entry.progress.completed}
            />
          )}
        </p>
      )}
      {(entry.input !== undefined || entry.partial) && (
        <pre>
          {entry.input !== undefined ? pretty(entry.input) : entry.partial}
        </pre>
      )}
      {entry.output !== undefined &&
        (renderOutput ? (
          renderOutput(entry)
        ) : (
          <pre aria-label={labels.output}>{pretty(entry.output)}</pre>
        ))}
      {entry.error && <span role="alert">{entry.error}</span>}
    </details>
  );
}
function Resource({
  entry,
  control,
  mode,
}: {
  entry: Extract<Entry, { kind: "artifact" }>;
  control: Controls;
  mode: Display["artifacts"];
}) {
  const a = useAction(),
    { labels } = useSettings(),
    v = entry.value;
  return (
    <div className={mode === "card" ? "auk-card" : "auk-resource"}>
      <strong>{v.title}</strong>{" "}
      <small>
        {v.mediaType} · v{v.version}
      </small>
      {control.actions?.openArtifact && control.capabilities?.openArtifact && (
        <button
          type="button"
          disabled={a.busy}
          onClick={() =>
            a.perform(
              entry.key,
              () =>
                control.actions!.openArtifact!({
                  sessionId: control.sessionId,
                  artifactId: v.artifactId,
                  version: v.version,
                }),
              false,
            )
          }
        >
          {labels.artifact}
        </button>
      )}
      {a.error && <span role="alert">{a.error}</span>}
    </div>
  );
}
function Row({
  e,
  p,
  mode,
}: {
  e: Entry;
  p: ConversationProps;
  mode: Display;
}) {
  const { labels } = useSettings(),
    control = {
      sessionId: p.state.sessionId,
      capabilities: p.capabilities,
      actions: p.actions,
    };
  const custom = p.renderEntry?.(e);
  if (custom !== undefined) return <>{custom}</>;
  switch (e.kind) {
    case "message":
      return (
        <article className={"auk-message auk-" + e.role}>
          <header>{labels[e.role]}</header>
          <Markdown
            remarkPlugins={[remarkGfm]}
            skipHtml
            components={{ img: ({ alt }) => <span>{alt}</span> }}
          >
            {e.text}
          </Markdown>
          {e.parts
            ?.filter((x) => x.kind !== "text")
            .map((x, i) => (
              <span className="auk-resource" key={i}>
                {p.renderResource?.(x) ?? x.label}
              </span>
            ))}
        </article>
      );
    case "reasoning":
      return mode.reasoning === "hidden" ? null : (
        <details
          className="auk-process"
          open={mode.reasoning === "expanded" || undefined}
        >
          <summary>{labels.summary}</summary>
          <p>{e.text}</p>
        </details>
      );
    case "tool":
      return mode.tools === "hidden" ? null : (
        <ToolCall
          entry={e}
          detailed={mode.tools === "detailed"}
          renderOutput={p.renderToolOutput}
        />
      );
    case "interaction":
      return mode.interactions === "host" ? null : (
        <Interaction {...control} entry={e} />
      );
    case "approval":
      return mode.approvals === "host" ? null : (
        <Approval {...control} entry={e} />
      );
    case "artifact":
      return mode.artifacts === "hidden" ? null : (
        <Resource entry={e} control={control} mode={mode.artifacts} />
      );
    case "activity":
      return mode.activities === "hidden" ? null : (
        <details
          className="auk-card"
          open={mode.activities === "detailed" || undefined}
        >
          <summary>
            {e.value.title} <small>{e.value.status}</small>
          </summary>
          <ol>
            {e.value.steps?.map((s) => (
              <li key={s.id}>
                {s.label} <small>{s.status}</small>
              </li>
            ))}
          </ol>
        </details>
      );
    case "task":
      return mode.tasks === "hidden" ? null : (
        <section className="auk-card">
          <strong>{e.value.title}</strong>{" "}
          <small data-status={e.value.status}>{e.value.status}</small>
          {mode.tasks === "detailed" && <p>{e.value.summary}</p>}
        </section>
      );
    case "usage":
      return mode.usage === "hidden" ? null : (
        <details
          className="auk-process"
          open={mode.usage === "detailed" || undefined}
        >
          <summary>
            {labels.usage} · {e.value.scope}
          </summary>
          <dl>
            {Object.entries(e.value.counts).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v ?? "—"}</dd>
              </div>
            ))}
          </dl>
        </details>
      );
    case "extension":
      return e.value.fallback ? <p>{e.value.fallback}</p> : null;
  }
}
export function Conversation(p: ConversationProps) {
  const { display, labels } = useSettings(),
    mode = { ...display, ...p.display };
  return (
    <section className="auk-conversation" aria-label={labels.input}>
      {p.connection && p.connection !== "connected" && (
        <p role="status">
          {p.connection === "connecting" ? labels.connecting : labels.offline}
        </p>
      )}
      {!p.state.entries.size && <p>{labels.empty}</p>}
      {[...p.state.entries.values()]
        .filter(
          (e) =>
            mode.subagents !== "hidden" ||
            !e.runId ||
            !p.state.runs.get(e.runId)?.meta.parentRunId ||
            e.kind === "task",
        )
        .map((e) => (
          <Row key={e.key} e={e} p={p} mode={mode} />
        ))}
      {[...p.state.runs.values()]
        .filter((r) => r.error)
        .map((r) => (
          <p role="alert" key={r.id}>
            {r.error}
          </p>
        ))}
    </section>
  );
}
export function PendingList(p: ConversationProps) {
  const control = { ...p, sessionId: p.state.sessionId };
  return (
    <div>
      {pendingEntries(p.state).map((e) =>
        e.kind === "approval" ? (
          <Approval key={e.key} {...control} entry={e} />
        ) : e.kind === "interaction" ? (
          <Interaction key={e.key} {...control} entry={e} />
        ) : null,
      )}
    </div>
  );
}
export function RunTree({ state }: { state: ConversationState }) {
  const { labels } = useSettings();
  const branch = (id: string): ReactNode => {
    const r = state.runs.get(id)!;
    const children = [...state.runs.values()].filter(
      (x) => x.meta.parentRunId === id,
    );
    return (
      <li key={id}>
        {r.meta.label ?? r.meta.agentId ?? r.id}{" "}
        <small data-status={r.status}>{r.status}</small>
        {children.length > 0 && <ul>{children.map((x) => branch(x.id))}</ul>}
      </li>
    );
  };
  return (
    <nav aria-label={labels.agents}>
      <ul>
        {[...state.runs.values()]
          .filter(
            (x) => !x.meta.parentRunId || !state.runs.has(x.meta.parentRunId),
          )
          .map((x) => branch(x.id))}
      </ul>
    </nav>
  );
}
