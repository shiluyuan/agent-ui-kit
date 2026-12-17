"use client";
import { useState } from "react";
import { downstreamSteps, inspectedNode, type WorkGraph } from "../core/work-graph.js";
import type { WorkRow } from "../core/work-details.js";

export function WorkDiagram({ graph, inspect }: { graph: WorkGraph; inspect: (row: WorkRow) => React.ReactNode }) {
  const [selected, select] = useState<string>();
  const current = inspectedNode(graph, selected);
  const id = current.row.id;
  const downstream = downstreamSteps(graph, id);
  return <div className="auk-diagram" role="group" aria-label={graph.diagram}>
    {graph.layers.map(({ nodes, links }, level) => <div key={level}>
      {links.length > 0 && <svg viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">
        {links.map(({d,from,to}, i) => <path key={i} d={d} data-on={from === id || to === id} />)}
      </svg>}
      <div className="auk-diagram-row">
        {nodes.map(({row,label,earlier}) => <button key={row.id} type="button" aria-label={label}
          data-downstream={downstream.has(row.id) || undefined}
          data-upstream={current.earlier?.ids.includes(row.id) || undefined}
          aria-pressed={row.id === id} onClick={() => select(row.id)} data-status={row.status}>
          <strong>{row.title}</strong>
          {row.caption && <span>{row.caption}</span>}
          {earlier && <span className="auk-earlier">{earlier.label}</span>}
          <span>{[row.stateLabel, row.duration].filter(Boolean).join(" · ")}</span>
        </button>)}
      </div>
    </div>)}
    {current.before.length > 0 && <p>{graph.needs} · {current.before.join(" / ")}</p>}
    {downstream.size > 0 && <p>{graph.downstream} · {downstream.size}</p>}
    <ol key={id}>{inspect({ ...current.row, selected: true })}</ol>
  </div>;
}
