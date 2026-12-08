"use client";
import type { Entry } from "../core/index.js";
import { useAction } from "./actions.js";
import type { ConversationProps } from "./conversation.js";
import type { Controls } from "./interactive.js";
import { useSettings, type Display } from "./theme.js";

const pretty = (v: unknown) =>
  typeof v === "string" ? v : JSON.stringify(v, null, 2);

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
