"use client";
import type { Entry } from "../core/types.js";
import { useSettings, type Display } from "./theme.js";

export function WorkspaceOutput({
  entry,
  mode,
}: {
  entry: Extract<Entry, { kind: "diff" | "terminal" }>;
  mode: Display;
}) {
  const { labels } = useSettings();
  const detail = entry.kind === "diff" ? mode.diffs : mode.terminal;
  if (!detail || detail === "hidden") return null;
  const value = entry.value;
  return (
    <details className="auk-process" open={detail === "detailed" || undefined}>
      <summary>
        {entry.kind === "diff"
          ? (entry.value.path ?? labels.filesChanged)
          : labels.terminal}
      </summary>
      {entry.kind === "terminal" ? (
        <pre>{entry.value.text}</pre>
      ) : entry.value.patch !== undefined ? (
        <pre>{entry.value.patch}</pre>
      ) : (
        <>
          {entry.value.oldText !== undefined && (
            <>
              <strong>{labels.before}</strong>
              <pre>{entry.value.oldText}</pre>
            </>
          )}
          <strong>{labels.after}</strong>
          <pre>{entry.value.newText}</pre>
        </>
      )}
      {value.truncated && <small>{labels.truncated}</small>}
    </details>
  );
}
