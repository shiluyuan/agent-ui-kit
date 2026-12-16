"use client";
import { WorkDiagram } from "./work-graph.js";
import { useState } from "react";
import {
  workDetailsView, type WorkDetailsProps, type WorkRow, type WorkSection,
} from "../core/work-details.js";
export type {
  WorkDetailsProps, WorkSource, WorkStep, WorkStatus,
} from "../core/work-details.js";

function Row({ row, saved }: { row: WorkRow; saved?: Map<string,boolean> }) {
  const [open, setOpen] = useState(saved?.get(row.id) ?? !!row.selected);
  const expandable = !!(row.detail || row.evidence?.length);
  const label = <>
    <span className="auk-work-title">{row.title}</span>
    {row.caption && <span className="auk-work-caption">{row.caption}</span>}
    {row.stateLabel && <span className="auk-work-state">{row.stateLabel}</span>}
    {row.duration && <span className="auk-work-time">{row.duration}</span>}
  </>;
  return <li data-status={row.status} data-selected={row.selected || undefined}>
    <div className="auk-work-line">
      {expandable ? (
        <button type="button" className="auk-work-label" aria-expanded={open}
          onClick={() => { saved?.set(row.id, !open); setOpen(!open); }}>{label}</button>
      ) : <div className="auk-work-label">{label}</div>}
      {row.actions.map(action => (
        <button type="button" key={action.type} data-action={action.type} onClick={action.run}
          aria-label={action.label + " " + row.title}>{action.label}</button>
      ))}
    </div>
    {open && expandable && <div className="auk-work-body">
      {row.detail}
      {!!row.evidence?.length && <dl>
        {row.evidence.map(({ label, text }, index) => (
          <div key={index}><dt>{label}</dt><dd>{text}</dd></div>
        ))}
      </dl>}
    </div>}
  </li>;
}

function Section({ part }: { part: WorkSection }) {
  const [open, setOpen] = useState(part.initialOpen);
  const [diagram, show] = useState(false);
  const [saved] = useState(() => new Map<string,boolean>());
  return <section data-part={part.id} aria-label={part.heading}>
    <button type="button" className="auk-work-toggle" aria-expanded={open}
      onClick={() => setOpen(!open)}>
      <span>{part.heading}</span><span>{part.summary}</span>
    </button>
    {open && part.graph && <button className="auk-diagram-toggle" type="button"
      onClick={() => show(!diagram)}>{diagram ? part.graph.list : part.graph.diagram}</button>}
    {open && diagram && part.graph && <WorkDiagram graph={part.graph} inspect={row => <Row row={row} />} />}
    {open && !(diagram && part.graph) && part.groups.map((group, i) => (
      <div key={i}>
        {group.name && <div className="auk-work-group">
          <span>{group.name}</span><span>{group.summary}</span>
        </div>}
        <ol aria-label={group.name}>
          {group.rows.map(row => <Row key={row.id} row={row} saved={part.graph ? saved : undefined} />)}
        </ol>
      </div>
    ))}
  </section>;
}

export function WorkDetails(props: WorkDetailsProps) {
  const parts = workDetailsView(props);
  return parts.length ? <div className="auk-work" lang={props.lang || "zh-CN"}>
    {parts.map(part => <Section key={part.id} part={part} />)}
  </div> : null;
}
