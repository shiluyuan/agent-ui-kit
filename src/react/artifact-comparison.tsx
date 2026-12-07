"use client";
import {
  readArtifactComparison,
  type ComparisonProps,
} from "../core/artifact-comparison.js";
import { useAction } from "./actions.js";

export function ArtifactComparisonCard(props: ComparisonProps) {
  return (
    <Comparison
      key={JSON.stringify([props.sessionId, props.entry.key])}
      {...props}
    />
  );
}
function Comparison({
  entry,
  sessionId,
  openArtifact,
  compact,
  versionLabel,
}: ComparisonProps) {
  const action = useAction();
  const card = readArtifactComparison(entry);
  if (!card) return <>{entry.value.fallback}</>;
  const body = (
    <ul>
      {card.changes.map((text, i) => (
        <li key={i}>{text}</li>
      ))}
    </ul>
  );
  return (
    <article className="auk-card" data-phase={card.ready ? "ready" : "draft"}>
      {compact ? (
        <details>
          <summary>{card.title}</summary>
          {body}
        </details>
      ) : (
        <>
          <strong>{card.title}</strong>
          {body}
        </>
      )}
      {[card.from, card.to]
        .filter((v): v is number => v !== undefined)
        .map((v) => {
          const label = versionLabel?.(v) ?? "v" + v;
          return card.ready && openArtifact ? (
            <button
              key={v}
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.perform(
                  String(v),
                  () =>
                    openArtifact({
                      sessionId,
                      artifactId: card.artifactId,
                      version: v,
                    }),
                  false,
                )
              }
            >
              {label}
            </button>
          ) : (
            <span key={v}> {label} </span>
          );
        })}
      {action.error && <span role="alert">{action.error}</span>}
    </article>
  );
}
