"use client";
import { createElement, useState, type ReactElement } from "react";
import type { Render } from "../core/decision-views.js";
import {
  capabilityScopeKey,
  createCapabilityFilter,
  renderCapabilityCenter,
  type CapabilityCenterProps,
} from "../core/capabilities.js";

export { capabilityZhCN } from "../core/capabilities.js";
export type * from "../core/capabilities.js";

const render: Render<ReactElement> = (
  tag,
  { class: className, onInput, ...props },
  ...children
) => {
  if (className) props.className = className;
  if (onInput) props.onChange = onInput;
  return createElement(tag, props, ...children);
};

function ScopedCenter(props: CapabilityCenterProps) {
  const [filter, setFilter] = useState(createCapabilityFilter);
  return renderCapabilityCenter(render, props, filter, setFilter);
}

export function CapabilityCenter(props: CapabilityCenterProps) {
  return <ScopedCenter key={capabilityScopeKey(props.report)} {...props} />;
}
