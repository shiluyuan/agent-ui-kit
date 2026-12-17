import { WorkDiagram } from "./work-graph.js";
import { defineComponent, h, ref, type DefineComponent, type PropType } from "vue";
import {
  workDetailsView, type WorkDetailsProps, type WorkRow, type WorkSection,
} from "../core/work-details.js";
export type {
  WorkDetailsProps, WorkSource, WorkStep, WorkStatus,
} from "../core/work-details.js";

const Row = defineComponent({
  props: { row: { type: Object as PropType<WorkRow>, required: true }, saved: Object as PropType<Map<string,boolean>> },
  setup(props) {
    const open = ref(props.saved?.get(props.row.id) ?? !!props.row.selected);
    return () => {
      const { row } = props;
      const expandable = !!(row.detail || row.evidence?.length);
      const label = [
        h("span", { class: "auk-work-title" }, row.title),
        row.caption && h("span", { class: "auk-work-caption" }, row.caption),
        row.stateLabel && h("span", { class: "auk-work-state" }, row.stateLabel),
        row.duration && h("span", { class: "auk-work-time" }, row.duration),
      ];
      return h("li", { "data-status": row.status, "data-selected": row.selected || undefined }, [
        row.timing && h("div", {class: "auk-time-track"}, [
          h("time", {datetime: row.timing.start, title: row.timing.start}, row.timing.clock),
          h("span", {"aria-hidden": true}, [h("i", {"data-live": row.timing.live || undefined,
            style: {marginInlineStart: row.timing.offset + "%", width: row.timing.width + "%"}})]),
        ]),
        h("div", { class: "auk-work-line" }, [
          expandable ? h("button", {
            type: "button", class: "auk-work-label", "aria-expanded": open.value,
            onClick: () => { props.saved?.set(row.id, !open.value); open.value = !open.value; },
          }, label) : h("div", { class: "auk-work-label" }, label),
          ...row.actions.map(action => h("button", {
            type: "button", key: action.type, "data-action": action.type, onClick: action.run,
            "aria-label": action.label + " " + row.title,
          }, action.label)),
        ]),
        open.value && expandable && h("div", { class: "auk-work-body" }, [
          row.detail,
          !!row.evidence?.length && h("dl", row.evidence.map(({ label, text }, index) =>
            h("div", { key: index }, [h("dt", label), h("dd", text)]))),
        ]),
      ]);
    };
  },
});

const Section = defineComponent({
  props: { part: { type: Object as PropType<WorkSection>, required: true } },
  setup(props) {
    const open = ref(props.part.initialOpen);
    const mode = ref<"list" | "diagram" | "timeline">("list");
    const saved = new Map<string,boolean>();
    return () => {
      const { part } = props;
      const diagram = mode.value === "diagram" && !!part.graph;
      const timeline = mode.value === "timeline" && !!part.timeline;
      return h("section", { "data-part": part.id, "aria-label": part.heading }, [
        h("button", {
          type: "button", class: "auk-work-toggle", "aria-expanded": open.value,
          onClick: () => { open.value = !open.value; },
        }, [h("span", part.heading), h("span", part.summary)]),
        open.value && (part.graph || part.timeline) && h("div", {class:"auk-work-modes"}, [
          part.graph && h("button", {
            class: "auk-diagram-toggle", type: "button", onClick: () => { mode.value = diagram ? "list" : "diagram"; },
          }, diagram ? part.graph.list : part.graph.diagram),
          part.timeline && h("button", {
            class: "auk-diagram-toggle", type: "button", onClick: () => { mode.value = timeline ? "list" : "timeline"; },
          }, timeline ? part.timeline.list : part.timeline.name),
        ]),
        open.value && diagram && part.graph && h(WorkDiagram, { graph: part.graph },
          { default: (row: WorkRow) => h(Row, { row }) }),
        open.value && timeline && part.timeline && h("div", {class: "auk-timeline"}, [
          h("div", {class:"auk-work-group"}, part.timeline.caption),
          h("ol", {"aria-label": part.timeline.name}, part.timeline.rows.map(row => h(Row, {key:row.id, row, saved}))),
        ]),
        open.value && !diagram && !timeline && part.groups.map((group, i) => h("div", { key: i }, [
          group.name && h("div", { class: "auk-work-group" }, [
            h("span", group.name), h("span", group.summary),
          ]),
          h("ol", { "aria-label": group.name }, group.rows.map(row => h(Row, { key: row.id, row, saved: part.graph || part.timeline ? saved : undefined }))),
        ])),
      ]);
    };
  },
});

export const WorkDetails: DefineComponent<WorkDetailsProps> = defineComponent({
  name: "WorkDetails",
  props: {
    lang: String as PropType<WorkDetailsProps["lang"]>,
    sourceTitle: String,
    stepTitle: String,
    initialStepId: String,
    sources: Array as PropType<WorkDetailsProps["sources"]>,
    steps: Array as PropType<WorkDetailsProps["steps"]>,
    sourcesOpen: Boolean,
    showDependencies: Boolean,
    showTimeline: Boolean,
    nowMs: Number,
    timeZone: String,
    retryLabel: String,
    stepsOpen: { type: Boolean, default: true },
    onOpenSource: Function as PropType<WorkDetailsProps["onOpenSource"]>,
    onRemoveSource: Function as PropType<WorkDetailsProps["onRemoveSource"]>,
    onRetryStep: Function as PropType<WorkDetailsProps["onRetryStep"]>,
  },
  setup(props) {
    return () => {
      const parts = workDetailsView(props);
      return parts.length ? h("div", { class: "auk-work", lang: props.lang || "zh-CN" },
        parts.map(part => h(Section, { key: part.id, part }))) : null;
    };
  },
});
