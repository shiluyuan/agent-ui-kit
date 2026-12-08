"use client";
import { type ReactNode } from "react";
import { Message, type MessageProps } from "./message.js";
import {
  pendingEntries,
  type ConversationState,
  type Entry,
  type Connection,
} from "../core/index.js";
import { useSettings, type Display, type Labels } from "./theme.js";
import { Approval, Interaction, type Controls } from "./interactive.js";
import {
  selectTimeline,
  type PresentationOptions,
} from "../core/presentation.js";
import { TimelineSection } from "./reading-position.js";
import { usePagedTimeline } from "./timeline.js";
import { WorkspaceOutput } from "./workspace.js";
import { useAction } from "./actions.js";

const connectionLabels = {
  connecting: "connecting",
  disconnected: "offline",
  "authentication-required": "loginRequired",
  forbidden: "forbidden",
} as const;
const failureLabels = new Map<string, keyof Labels>([
  ["claude.authentication_failed", "authFailed"],
  ["claude.rate_limit", "rateLimited"],
  ["runtime.process_ack_timeout", "bindingTimeout"],
  ["runtime.session_ack_timeout", "bindingTimeout"],
  ["runtime.ack_timeout", "slowStorage"],
  ["runtime.deadline", "deadline"],
] as const);

const pretty = (v: unknown) =>
  typeof v === "string" ? v : JSON.stringify(v, null, 2);
export interface ConversationProps
  extends Omit<Controls, "sessionId">,
    PresentationOptions {
  state: ConversationState;
  connection?: Connection;
  /** Number of most recent timeline entries to render in each page. */
  pageSize?: number;
  renderEntry?: (entry: Entry) => ReactNode | undefined;
  renderToolOutput?: (entry: Extract<Entry, { kind: "tool" }>) => ReactNode;
  renderResource?: MessageProps["renderResource"];
  renderMessageAvatar?: (entry: MessageProps["entry"]) => ReactNode;
  renderMessageActions?: (entry: MessageProps["entry"]) => ReactNode;
  renderArtifactPreview?: (entry: Extract<Entry, { kind: "artifact" }>) => ReactNode;
  emptyContent?: ReactNode;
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
  preview,
}: {
  preview?: ConversationProps["renderArtifactPreview"];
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
      {mode === "card" && preview?.(entry)}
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
function TaskLink({ control, taskId }: { control: Controls; taskId: string }) {
  const action = useAction(),
    { labels } = useSettings();
  if (!control.actions?.openTask || !control.capabilities?.openTask)
    return null;
  return (
    <>
      <button
        type="button"
        disabled={action.busy}
        onClick={() =>
          action.perform(
            taskId,
            () =>
              control.actions!.openTask!({
                sessionId: control.sessionId,
                taskId,
              }),
            false,
          )
        }
      >
        {labels.openTask}
      </button>
      {action.error && <span role="alert">{action.error}</span>}
    </>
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
        <Message entry={e} renderResource={p.renderResource}
          avatar={p.renderMessageAvatar?.(e)} actions={p.renderMessageActions?.(e)} />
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
        <Resource entry={e} control={control} mode={mode.artifacts} preview={p.renderArtifactPreview} />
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
          <TaskLink control={control} taskId={e.id} />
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
          {Object.keys(e.value.counts).length ? (
            <dl>
              {Object.entries(e.value.counts).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v ?? labels.unknown}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>{labels.unknown}</p>
          )}
        </details>
      );
    case "diff":
    case "terminal":
      return <WorkspaceOutput entry={e} mode={mode} />;
    case "input":
      return mode.inputReceipts === "summary" ? (
        <p className="auk-process">
          {labels.inputReceipt} · {labels[e.value.state]}
        </p>
      ) : null;
    case "delegation":
      return mode.subagents === "hidden" ? null : (
        <section className="auk-card">
          <strong>{e.value.agentId ?? e.value.nativeChildId}</strong>{" "}
          <small>{e.value.status ?? e.value.phase}</small>
          {mode.subagents === "detailed" && e.value.summary && (
            <p>{e.value.summary}</p>
          )}
        </section>
      );
    case "extension":
      return e.value.fallback ? <p>{e.value.fallback}</p> : null;
  }
}
export function Conversation(p: ConversationProps) {
  return <ConversationView key={p.state.sessionId} {...p} />;
}
function ConversationView(p: ConversationProps) {
  const { display, labels } = useSettings();
  const {
    rows,
    hasEarlier,
    showEarlier,
    display: mode,
  } = usePagedTimeline(
    p.state,
    {
      preset: p.preset,
      display: p.display,
      customExtensions: Boolean(p.renderEntry),
    },
    display,
    p.pageSize,
  );
  const failures = [...p.state.runs.values()].filter(
    (r) => r.status === "failed" || r.status === "interrupted" || r.error,
  );
  return (
    <TimelineSection
      key={p.state.sessionId}
      paged={Number.isSafeInteger(p.pageSize) && Number(p.pageSize) > 0}
      label={labels.input}
    >
      {p.connection && p.connection !== "connected" && (
        <p role="status">{labels[connectionLabels[p.connection]]}</p>
      )}
      {!rows.length && !failures.length && (p.emptyContent === undefined ? <p>{labels.empty}</p> : p.emptyContent)}
      {hasEarlier && (
        <button type="button" onClick={showEarlier}>
          {labels.earlier}
        </button>
      )}
      {rows.map((row) =>
        row.kind === "entry" ? (
          <Row key={row.key} e={row.entry} p={p} mode={mode} />
        ) : (
          <details className="auk-process" key={row.key}>
            <summary>
              {labels.processSteps} ({row.entries.length})
            </summary>
            {row.entries.map((e) => (
              <Row key={e.key} e={e} p={p} mode={mode} />
            ))}
          </details>
        ),
      )}
      {failures.map((r) => (
        <p role="alert" key={r.id} data-run-id={r.id}>
          {r.error ??
            labels[
              failureLabels.get(r.code ?? "") ??
                (r.status === "interrupted" ? "interrupted" : "failed")
            ]}
        </p>
      ))}
    </TimelineSection>
  );
}
export function PendingList(p: ConversationProps & { routedOnly?: boolean }) {
  const { display } = useSettings();
  const pending = p.routedOnly
    ? selectTimeline(p.state, p, display).inbox
    : pendingEntries(p.state);
  const control = { ...p, sessionId: p.state.sessionId };
  return (
    <div key={p.state.sessionId}>
      {pending.map((e) =>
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
        <small data-status={r.status}>
          {r.status === "ended" ? labels.ended : r.status}
        </small>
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
