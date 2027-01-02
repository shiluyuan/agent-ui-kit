"use client";
import { Fragment, type ReactNode } from "react";
import type { JsonValue } from "../core/runtime-to-ui.js";
import type { SurfaceNode, SurfaceState } from "../surfaces/types.js";

export interface SurfaceAction {
  surfaceId: string;
  nodeId: string;
  name: string;
  input?: JsonValue;
}

export interface SurfaceRendererProps {
  state: SurfaceState;
  onAction?: (action: SurfaceAction) => void;
  /** Host-owned escape hatch for a catalog component with a custom renderer. */
  renderComponent?: (node: SurfaceNode, children: ReactNode) => ReactNode | undefined;
}

function propsOf(node: SurfaceNode) {
  return (node.props ?? {}) as Record<string, JsonValue>;
}
function text(value: JsonValue | undefined, fallback = "") {
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
}
function childrenOf(node: SurfaceNode, render: (node: SurfaceNode) => ReactNode) {
  return node.children?.map((child) => <Fragment key={child.id}>{render(child)}</Fragment>) ?? null;
}

function safeNode(
  node: SurfaceNode,
  state: SurfaceState,
  onAction: SurfaceRendererProps["onAction"],
  renderComponent: SurfaceRendererProps["renderComponent"],
): ReactNode {
  const props = propsOf(node);
  const render = (child: SurfaceNode) => safeNode(child, state, onAction, renderComponent);
  const children = childrenOf(node, render);
  const custom = renderComponent?.(node, children);
  if (custom !== undefined) return custom;
  switch (node.component) {
    case "Text":
      return <p className="auk-surface-text">{text(props.text, text(props.label))}</p>;
    case "TextField":
      return <label className="auk-surface-field">
        {text(props.label, node.id)}
        <input value={text(props.value)} placeholder={text(props.placeholder)}
          onChange={(event) => onAction?.({ surfaceId: state.surfaceId, nodeId: node.id, name: "change", input: { value: event.currentTarget.value } })} />
      </label>;
    case "ChoicePicker": {
      const options = Array.isArray(props.options) ? props.options : [];
      return <label className="auk-surface-field">
        {text(props.label, node.id)}
        <select value={text(props.value)} onChange={(event) => onAction?.({ surfaceId: state.surfaceId, nodeId: node.id, name: "change", input: { value: event.currentTarget.value } })}>
          {options.map((option, index) => {
            const value = typeof option === "object" && option !== null && !Array.isArray(option)
              ? text((option as Record<string, JsonValue>).value, text((option as Record<string, JsonValue>).id, String(index)))
              : text(option, String(index));
            const label = typeof option === "object" && option !== null && !Array.isArray(option)
              ? text((option as Record<string, JsonValue>).label, value)
              : value;
            return <option key={value + ":" + index} value={value}>{label}</option>;
          })}
        </select>
      </label>;
    }
    case "Button":
      return <button type="button" onClick={() => onAction?.({
        surfaceId: state.surfaceId,
        nodeId: node.id,
        name: text(props.action, "click"),
        ...(props.input === undefined ? {} : { input: props.input }),
      })}>{text(props.label, text(props.text, node.id))}</button>;
    case "Column":
      return <div className="auk-surface-column">{children}</div>;
    case "Row":
      return <div className="auk-surface-row">{children}</div>;
    case "Card":
      return <section className="auk-surface-card">{children}</section>;
    case "Image":
      return <figure className="auk-surface-image" aria-label={text(props.alt, node.id)}>
        <span>{text(props.alt, text(props.label, "Image"))}</span>
      </figure>;
    case "Divider":
      return <hr />;
    default:
      return <div className="auk-surface-unknown" data-component={node.component}>{children}</div>;
  }
}

/** Render only catalog-approved Surface nodes. No generated code is executed. */
export function SurfaceRenderer({ state, onAction, renderComponent }: SurfaceRendererProps) {
  return <section className="auk-surface" data-surface-id={state.surfaceId} data-status={state.status}>
    {state.tree ? safeNode(state.tree, state, onAction, renderComponent) : null}
    {state.error && <p role="alert">{state.error.message}</p>}
  </section>;
}
