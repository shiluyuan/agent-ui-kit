"use client";
import { createElement, useState, type ReactElement } from "react";
import { processView, type ProcessProps } from "../core/process-view.js";
import {
  evidenceView,
  sqlCodeView,
  type EvidenceProps,
} from "../core/evidence.js";
import type { Render } from "../core/decision-views.js";
export type {
  ProcessProps,
  ProcessOptions,
  ProcessTiming,
} from "../core/process-view.js";
export type { EvidenceProps, SqlEvidence } from "../core/evidence.js";
const render: Render<ReactElement> = (
  tag,
  { class: className, ...props },
  ...children
) => createElement(tag, { className, ...props }, ...children);
export function ProcessTimeline(props: ProcessProps) {
  const [opened, set] = useState(() => new Map<string, boolean>());
  return processView(render, props, opened, (k, v) =>
    set((prev) => new Map(prev).set(k, v)),
  );
}
export function SqlCode({ sql }: { sql: string }) {
  return sqlCodeView(render, sql);
}
export function ExecutionEvidence(props: EvidenceProps) {
  return (
    <Group
      key={JSON.stringify([props.state.sessionId, props.runId])}
      {...props}
    />
  );
}
function Group(props: EvidenceProps) {
  const [open, set] = useState(props.initiallyOpen ?? true);
  return evidenceView(render, props, open, () => set(!open));
}
