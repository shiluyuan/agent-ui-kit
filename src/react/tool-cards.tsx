"use client";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  resolveToolCard,
  sortToolTable,
  toolCardLabels,
  toolCardText,
  toolTablePage,
  type ToolCard,
  type ToolCardEntry,
  type ToolCardOptions,
  type ToolTableView,
} from "../core/tool-cards.js";
import { useSettings } from "./theme.js";

export interface ToolOutputCardProps extends ToolCardOptions {
  renderCustom?: (entry: ToolCardEntry) => ReactNode;
}

export function ToolOutputCard(props: ToolOutputCardProps) {
  const { entry, sessionId, registry } = props;
  const card = useMemo(() => resolveToolCard({ entry, sessionId, registry }), [entry, sessionId, registry]);
  const key = JSON.stringify([sessionId, entry.key, entry.name, card.kind, "request" in card && card.request]);
  return <Output key={key} {...props} card={card} />;
}

function Output({ card, entry, labels, renderCustom, openResource }: ToolOutputCardProps & { card: ToolCard }) {
  const output = useSettings().labels.output;
  const text = { ...toolCardLabels, ...labels };
  const [view, setView] = useState<ToolTableView>({ page: 0 });
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const pending = useRef(false);
  const fallback = () => <pre aria-label={output}>{toolCardText(entry.output)}</pre>;
  if (card.kind === "text") return fallback();
  if (card.kind === "custom") {
    try {
      return <>{renderCustom?.(entry) ?? fallback()}</>;
    } catch {
      return fallback();
    }
  }
  if (card.kind === "table") {
    const { rows, page, pages } = toolTablePage(card, view);
    return (
      <div className="auk-tool-card" data-card="table">
        <div className="auk-tool-scroll" role="region" aria-label={card.title ?? output} tabIndex={0}>
          <table>
            {card.title && <caption>{card.title}</caption>}
            <thead>
              <tr>
                {card.columns.map((name, i) => (
                  <th key={name} scope="col" aria-sort={view.column === i ? view.direction : undefined}>
                    <button type="button" onClick={() => setView(sortToolTable(view, i))}>
                      {name}
                      <span aria-hidden="true">{view.column !== i ? " ↕" : view.direction === "ascending" ? " ↑" : " ↓"}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {row.map((v, j) => <td key={j}>{String(v ?? "—")}</td>)}
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={card.columns.length}>{text.empty}</td></tr>}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="auk-tool-pages">
            <button type="button" disabled={!page} onClick={() => setView({ ...view, page: page - 1 })}>
              {text.previous}
            </button>
            <span aria-live="polite">{page + 1} / {pages}</span>
            <button type="button" disabled={page === pages - 1} onClick={() => setView({ ...view, page: page + 1 })}>
              {text.next}
            </button>
          </div>
        )}
      </div>
    );
  }
  if (card.kind === "chart") {
    return (
      <figure className="auk-tool-card" data-card="chart" aria-label={card.title ?? output}>
        {card.title && <figcaption>{card.title}</figcaption>}
        <ul>
          {card.points.map(({ label, value, width }, i) => (
            <li key={i}>
              <span>{label}</span>
              <span aria-hidden="true" className="auk-tool-track">
                <span data-negative={value < 0} style={{ width }} />
              </span>
              <span>{value}</span>
            </li>
          ))}
        </ul>
      </figure>
    );
  }
  const open = async () => {
    if (!openResource || pending.current) return;
    pending.current = true;
    setState("busy");
    try {
      await openResource({ ...card.request });
      setState("idle");
    } catch {
      setState("failed");
    } finally {
      pending.current = false;
    }
  };
  return (
    <div className="auk-tool-card" data-card={card.kind}>
      <small>{text[card.kind]}</small>{" "}
      {openResource ? (
        <button type="button" disabled={state === "busy"} aria-busy={state === "busy"} onClick={open}>
          {card.title}
        </button>
      ) : <strong>{card.title}</strong>}
      {state === "failed" && <span role="alert">{text.openFailed}</span>}
    </div>
  );
}
