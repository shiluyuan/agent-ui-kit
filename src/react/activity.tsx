"use client";
import type { Detail, Entry } from "../core/index.js";
import { StatusLabel } from "./conversation-cards.js";
import { useSettings } from "./theme.js";

export interface ActivityCardProps {
  entry: Extract<Entry, { kind: "activity" }>;
  mode?: Detail;
}

export function ActivityCard({ entry, mode }: ActivityCardProps) {
  const { display } = useSettings();
  const detail = mode ?? display.activities;
  if (detail === "hidden") return null;
  const { title, status, steps, completed, total } = entry.value;
  return (
    <details className="auk-card auk-activity" open={detail === "detailed" || undefined}>
      <summary>
        {title} <StatusLabel status={status} />
        {total !== undefined && completed !== undefined && (
          <span className="auk-activity-count"> {completed} / {total}</span>
        )}
      </summary>
      {entry.value.explanation && <p>{entry.value.explanation}</p>}
      {total !== undefined && completed !== undefined && completed <= total && (
        <progress aria-label={title} value={completed} max={total} />
      )}
      {!!steps?.length && (
        <ol>
          {steps.map(s => (
            <li key={s.id}>
              {s.label} <StatusLabel status={s.status} />
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
