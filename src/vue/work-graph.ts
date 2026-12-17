import { defineComponent, h, ref, type PropType } from "vue";
import { downstreamSteps, inspectedNode, type WorkGraph } from "../core/work-graph.js";

export const WorkDiagram = defineComponent({
  props: { graph: { type: Object as PropType<WorkGraph>, required: true } },
  setup(props, { slots }) {
    const selected = ref<string>();
    return () => {
      const { graph } = props;
      const current = inspectedNode(graph, selected.value);
      const id = current.row.id;
      const downstream = downstreamSteps(graph, id);
      return h("div", { class: "auk-diagram", role: "group", "aria-label": graph.diagram }, [
        ...graph.layers.map(({ nodes, links }, level) => h("div", { key: level }, [
          links.length ? h("svg", { viewBox: "0 0 100 16", preserveAspectRatio: "none", "aria-hidden": true },
            links.map(({d,from,to}, i) => h("path", {key: i, d, "data-on": from === id || to === id}))) : null,
          h("div", { class: "auk-diagram-row" }, nodes.map(({row,label,earlier}) =>
            h("button", { key: row.id, type: "button", "aria-label": label, "aria-pressed": row.id === id,
              "data-downstream": downstream.has(row.id) || undefined,
              "data-upstream": current.earlier?.ids.includes(row.id) || undefined,
              onClick: () => { selected.value = row.id; }, "data-status": row.status }, [
                h("strong", row.title), row.caption && h("span", row.caption),
                earlier && h("span", { class: "auk-earlier" }, earlier.label), h("span", [row.stateLabel, row.duration].filter(Boolean).join(" · ")),
              ]))),
        ])),
        current.before.length ? h("p", graph.needs + " · " + current.before.join(" / ")) : null,
        downstream.size > 0 && h("p", graph.downstream + " · " + downstream.size),
        h("ol", { key: id }, slots.default?.({ ...current.row, selected: true })),
      ]);
    };
  },
});
