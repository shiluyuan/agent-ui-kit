"use client";
import { type ReactNode } from "react";
import {
  ProcessTimeline,
  type ProcessOptions,
  type ProcessTiming,
} from "./process.js";
import type { ToolOutputCardProps } from "./tool-cards.js";
import type { MessageProps } from "./message.js";
import {
  buildRunForest,
  type RunBranch,
  pendingEntries,
  type ConversationState,
  type Entry,
  type Connection,
} from "../core/index.js";
import { useSettings, type Labels } from "./theme.js";
import { Approval, Interaction, type Controls } from "./interactive.js";
import { selectInbox, type PresentationOptions } from "../core/presentation.js";
import { TimelineSection } from "./reading-position.js";
import { usePagedTimeline } from "./timeline.js";
import { StatusLabel } from "./conversation-cards.js";
import { ConversationRow } from "./conversation-row.js";

export { ToolCall } from "./conversation-cards.js";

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

export interface ConversationProps
  extends Omit<Controls, "sessionId">, PresentationOptions {
  state: ConversationState;
  connection?: Connection;
  /** Number of most recent timeline entries to render in each page. */
  pageSize?: number;
  renderEntry?: (entry: Entry) => ReactNode | undefined;
  /** Optional registry for completed tool output. renderToolOutput takes precedence. */
  toolCards?: Omit<ToolOutputCardProps, "sessionId" | "entry">;
  renderToolOutput?: (entry: Extract<Entry, { kind: "tool" }>) => ReactNode;
  renderResource?: MessageProps["renderResource"];
  renderMessageAvatar?: (entry: MessageProps["entry"]) => ReactNode;
  renderMessageActions?: (entry: MessageProps["entry"]) => ReactNode;
  renderArtifactPreview?: (
    entry: Extract<Entry, { kind: "artifact" }>,
  ) => ReactNode;
  emptyContent?: ReactNode;
  process?: ProcessOptions;
  preparingRunId?: string;
  timingForRun?: (runId: string) => ProcessTiming | undefined;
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
  const preparing =
    mode.processGroups === "adaptive" &&
    p.preparingRunId &&
    !rows.some(
      (row) =>
        (row.kind === "entry" ? row.entry.runId : row.runId) ===
        p.preparingRunId,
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
      {!preparing &&
        !rows.length &&
        !failures.length &&
        (p.emptyContent === undefined ? <p>{labels.empty}</p> : p.emptyContent)}
      {hasEarlier && (
        <button type="button" onClick={showEarlier}>
          {labels.earlier}
        </button>
      )}
      {rows.map((row) =>
        row.kind === "entry" ? (
          <ConversationRow key={row.key} e={row.entry} p={p} mode={mode} />
        ) : mode.processGroups === "adaptive" ? (
          <ProcessTimeline
            {...p.process}
            key={row.key}
            state={p.state}
            runId={row.runId}
            entries={row.entries}
            timing={row.runId ? p.timingForRun?.(row.runId) : undefined}
          />
        ) : (
          <details className="auk-process" key={row.key}>
            <summary>
              {labels.processSteps} ({row.entries.length})
            </summary>
            {row.entries.map((e) => (
              <ConversationRow key={e.key} e={e} p={p} mode={mode} />
            ))}
          </details>
        ),
      )}
      {preparing && (
        <ProcessTimeline state={p.state} runId={p.preparingRunId!} preparing />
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
    ? selectInbox(p.state, p, display)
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
  const branch = ({ run, children }: RunBranch): ReactNode => (
    <li key={run.id}>
      {run.meta.label ?? run.meta.agentId ?? run.id}{" "}
      <StatusLabel
        status={run.status}
        fallback={run.status === "ended" ? labels.ended : undefined}
      />
      {children.length > 0 && <ul>{children.map(branch)}</ul>}
    </li>
  );
  return (
    <nav aria-label={labels.agents}>
      <ul>{buildRunForest(state).map(branch)}</ul>
    </nav>
  );
}
export { PendingList as Inbox };
