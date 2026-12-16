import { defineComponent, h, getCurrentInstance, type VNode } from "vue";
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
export const DecisionFields = defineComponent(
  (props: DecisionProps) => {
    const id = "auk-" + getCurrentInstance()!.uid;
    return () => decisionView(render, id, props);
  },
  { props: ["fields", "answers", "disabled", "onChange"] },
);
export const TeamPlan = defineComponent(
  (props: PlanProps) => () => planView(render, props),
  { props: ["items", "disabled", "onChange"] },
);
export const ChangeReview = defineComponent(
  (props: ReviewProps) => () => reviewView(render, props),
  { props: ["changes", "selected", "disabled", "onChange"] },
);
