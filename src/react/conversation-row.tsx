"use client";
import { ActivityCard } from "./activity.js";
import { ToolOutputCard } from "./tool-cards.js";
import type { Entry } from "../core/index.js";
import {
  ProcessTime,
  Resource,
  StatusLabel,
  TaskLink,
  ToolCall,
} from "./conversation-cards.js";
import type { ConversationProps } from "./conversation.js";
import { Approval, Interaction } from "./interactive.js";
import { Message } from "./message.js";
import { useSettings, type Display } from "./theme.js";
import { WorkspaceOutput } from "./workspace.js";

export function ConversationRow({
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
      receiptTimeoutMs: p.receiptTimeoutMs,
      actions: p.actions,
    };
  const cards = p.toolCards;
  if (e.kind === "reasoning" && e.visibility !== "public-summary") return null;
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
          <summary>
            {labels.summary}
            {mode.processTime === "shown" && <ProcessTime entry={e} />}
          </summary>
          <p>{e.text}</p>
        </details>
      );
    case "tool":
      return mode.tools === "hidden" ? null : (
        <ToolCall
          entry={e}
          detailed={mode.tools === "detailed"}
          showTime={mode.processTime === "shown"}
          renderOutput={
            p.renderToolOutput ?? (cards
              ? (entry) => <ToolOutputCard {...cards} sessionId={p.state.sessionId} entry={entry} />
              : undefined)
          }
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
      return <ActivityCard entry={e} mode={mode.activities} />;
    case "task":
      return mode.tasks === "hidden" ? null : (
        <section className="auk-card">
          <strong>{e.value.title}</strong>{" "}
          <StatusLabel status={e.value.status} />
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
    case "prompt":
      return mode.inputReceipts === "summary" ? (
        <p className="auk-process">
          {labels.promptReceipt} · {labels[e.value.state]}
        </p>
      ) : null;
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
