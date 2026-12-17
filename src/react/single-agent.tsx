"use client";
import { createElement, type ReactElement } from "react";
import {
  renderSingleAgentBar,
  type SingleAgentBarProps,
} from "../core/single-agent.js";
export type {
  SingleAgentBarProps,
  SingleAgentView,
  SingleAgentAction,
} from "../core/single-agent.js";
export function SingleAgentBar(props: SingleAgentBarProps) {
  return renderSingleAgentBar<ReactElement>(
    (tag, { class: className, ...attrs }, ...children) =>
      createElement(tag, { className, ...attrs }, ...children),
    props,
  );
}
