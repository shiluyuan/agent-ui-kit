import {
  defineComponent,
  type DefineComponent,
  type PropType,
  h,
  getCurrentInstance,
  type VNode,
} from "vue";
import type {
  DecisionProps,
  PlanProps,
  ReviewProps,
} from "../core/decisions.js";
import {
  decisionView,
  planView,
  reviewView,
  type Render,
} from "../core/decision-views.js";
const render: Render<VNode> = (tag, props, ...children) =>
  h(tag, props, children);
export const DecisionFields: DefineComponent<DecisionProps> = defineComponent({
  name: "DecisionFields",
  props: {
    disabled: Boolean,
    fields: {
      type: Array as PropType<DecisionProps["fields"]>,
      required: true,
    },
    answers: {
      type: Object as PropType<DecisionProps["answers"]>,
      required: true,
    },
    onChange: {
      type: Function as PropType<DecisionProps["onChange"]>,
      required: true,
    },
  },
  setup(props) {
    const id = "auk-" + getCurrentInstance()!.uid;
    return () => decisionView(render, id, props);
  },
});
export const TeamPlan: DefineComponent<PlanProps> = defineComponent({
  name: "TeamPlan",
  props: {
    disabled: Boolean,
    items: { type: Array as PropType<PlanProps["items"]>, required: true },
    onChange: {
      type: Function as PropType<PlanProps["onChange"]>,
      required: true,
    },
  },
  setup(props) {
    return () => planView(render, props);
  },
});
export const ChangeReview: DefineComponent<ReviewProps> = defineComponent({
  name: "ChangeReview",
  props: {
    disabled: Boolean,
    changes: {
      type: Array as PropType<ReviewProps["changes"]>,
      required: true,
    },
    selected: {
      type: Array as PropType<ReviewProps["selected"]>,
      required: true,
    },
    onChange: {
      type: Function as PropType<ReviewProps["onChange"]>,
      required: true,
    },
  },
  setup(props) {
    return () => reviewView(render, props);
  },
});
