import type { WorkRow, WorkStep } from "./work-details.js";

export interface WorkGraphLayer {
  nodes: {
    row: WorkRow; before: string[]; label: string;
    /** Earlier, non-adjacent parents use a badge and highlight, not misleading short curves. */
    earlier?: { ids: string[]; label: string };
  }[];
  links: { d: string; from: string; to: string }[];
}

export interface WorkGraph {
  layers: WorkGraphLayer[];
  diagram: string;
  list: string;
  needs: string;
  downstream: string;
}

/** Project only explicitly supplied dependencies. A partial,
 * invalid, or oversized snapshot stays a list. Never infer edges from order.
 * Bound the chart independently of the size of the host's execution log. */
export function workGraphView(
  steps: readonly WorkStep[], rows: readonly WorkRow[], english = false,
): WorkGraph | undefined {
  if (steps.length < 2 || steps.length > 48 || rows.length !== steps.length) return;
  const byId = new Map(rows.map(row => [row.id, row]));
  if (byId.size !== steps.length) return;
  const remaining = new Map<string, readonly string[]>();
  for (const step of steps) {
    const edges = step.dependsOn;
    if (!step.id || !byId.has(step.id) || remaining.has(step.id) || !Array.isArray(edges) ||
        edges.length > 4 || new Set(edges).size !== edges.length) return;
    remaining.set(step.id, edges);
  }
  const needs = english ? "Depends on" : "前置步骤";
  const layers: WorkGraphLayer[] = [];
  const placed = new Set<string>();
  const center = (i: number, n: number) => 100 * (i + .5) / n;
  const describe = (row: WorkRow) => [row.title, row.caption].filter(Boolean).join(" · ");
  while (remaining.size) {
    const prev = layers.at(-1)?.nodes ?? [];
    const ready = [...remaining].filter(([, parents]) =>
      parents.every(parent => placed.has(parent)));
    if (!ready.length || ready.length > 4) return;
    const links: WorkGraphLayer["links"] = [];
    const nodes = ready.map(([id, parents], i) => {
      const row = byId.get(id)!;
      remaining.delete(id);
      placed.add(id);
      const ids: string[] = [];
      const before = parents.map(parent => {
        const from = prev.findIndex(n => n.row.id === parent);
        if (from < 0) {
          ids.push(parent);
          return describe(byId.get(parent)!);
        }
        const x = center(from, prev.length), y = center(i, ready.length);
        links.push({ d: `M${x} 0 C${x} 11 ${y} 5 ${y} 16`, from: parent, to: id });
        return describe(prev[from].row);
      });
      const label = [describe(row), row.stateLabel, row.duration, before.length && needs + " " + before.join(" / ")]
        .filter(Boolean).join(" · ");
      if (!ids.length) return { row, before, label };
      const extra = english ? `+${ids.length} earlier` : `跨层依赖 ${ids.length}`;
      return { row, before, label, earlier: { ids, label: extra } };
    });
    layers.push({ nodes, links });
  }
  if (layers.length < 2) return;
  return { layers, needs, downstream: english ? "Downstream steps" : "后续依赖", diagram: english ? "Dependencies" : "依赖图", list: english ? "List" : "步骤列表" };
}

export function inspectedNode(graph: WorkGraph, id?: string) {
  const nodes = graph.layers.flatMap(layer => layer.nodes);
  return nodes.find(n => n.row.id === id) ?? nodes.find(n => n.row.status === "failed") ??
    nodes.find(n => n.row.selected) ?? nodes.find(n => n.row.status === "running") ?? nodes[0];
}

/** Reachability, not a prediction of which tasks the host will retry. */
export function downstreamSteps(graph: WorkGraph, id: string) {
  const affected = new Set<string>();
  for (const layer of graph.layers) {
    const reaches = (from: string) => from === id || affected.has(from);
    for (const link of layer.links) if (reaches(link.from)) affected.add(link.to);
    for (const node of layer.nodes)
      if (node.earlier?.ids.some(reaches)) affected.add(node.row.id);
  }
  return affected;
}
