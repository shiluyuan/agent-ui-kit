"use client";
import type { Entry } from "../core/index.js";
import { processClock } from "../core/presentation.js";
import { useAction } from "./actions.js";
import type { ConversationProps } from "./conversation.js";
import type { Controls } from "./interactive.js";
import { useSettings, type Display } from "./theme.js";

const pretty = (v: unknown) =>
  typeof v === "string" ? v : JSON.stringify(v, null, 2);

/** Keep the protocol code available to styles and host integrations. */
export function StatusLabel({ status, fallback }: { status: string; fallback?: string }) {
  const { labels } = useSettings();
  const text = status === "succeeded" ? labels.succeeded : fallback;
  return <small data-status={status}>{text ?? status}</small>;
}

export function ProcessTime({ entry }: { entry: Entry }) {
  const clock = processClock(entry);
  return clock ? (
    <time className="auk-process-time" dateTime={entry.createdAt} title={entry.createdAt}>
      {clock}
    </time>
  ) : null;
}

export function ToolCall({
  entry,
  detailed,
  showTime,
  renderOutput,
}: {
  entry: Extract<Entry, { kind: "tool" }>;
  detailed?: boolean;
  showTime?: boolean;
  renderOutput?: ConversationProps["renderToolOutput"];
}) {
  const { labels } = useSettings();
  return (
    <details className="auk-process" open={detailed || undefined}>
      <summary>
        {entry.name}{" "}
        <StatusLabel status={entry.status} fallback={entry.status === "unknown" ? labels.unknown : undefined} />
        {showTime && <ProcessTime entry={entry} />}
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
export function Resource({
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
export function TaskLink({ control, taskId }: { control: Controls; taskId: string }) {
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
