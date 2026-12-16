"use client";
import { createElement, useId, type ReactElement } from "react";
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
const render: Render<ReactElement> = (
  tag,
  { onInput, ...props },
  ...children
) => {
  if (onInput) props.onChange = onInput;
  return createElement(tag, props, ...children);
};
export function DecisionFields(props: DecisionProps) {
  return decisionView(render, useId(), props);
}
export function TeamPlan(props: PlanProps) {
  return planView(render, props);
}
export function ChangeReview(props: ReviewProps) {
  return reviewView(render, props);
}
