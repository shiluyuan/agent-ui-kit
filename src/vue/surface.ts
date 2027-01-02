import { defineComponent, h, type DefineComponent, type PropType, type VNodeChild } from "vue";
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
  renderComponent?: (node: SurfaceNode, children: VNodeChild) => VNodeChild | undefined;
}
function propsOf(node: SurfaceNode) { return (node.props ?? {}) as Record<string, JsonValue>; }
function text(value: JsonValue | undefined, fallback = "") { return typeof value === "string" || typeof value === "number" ? String(value) : fallback; }

function renderNode(node: SurfaceNode, state: SurfaceState, onAction?: SurfaceRendererProps["onAction"], custom?: SurfaceRendererProps["renderComponent"]): VNodeChild {
  const props = propsOf(node);
  const children = node.children?.map((child) => renderNode(child, state, onAction, custom)) ?? [];
  const override = custom?.(node, children);
  if (override !== undefined) return override;
  switch (node.component) {
    case "Text": return h("p", { class: "auk-surface-text" }, text(props.text, text(props.label)));
    case "TextField": return h("label", { class: "auk-surface-field" }, [
      text(props.label, node.id),
      h("input", { value: text(props.value), placeholder: text(props.placeholder), onInput: (event: Event) => onAction?.({ surfaceId: state.surfaceId, nodeId: node.id, name: "change", input: { value: (event.currentTarget as HTMLInputElement).value } }) }),
    ]);
    case "ChoicePicker": {
      const options = Array.isArray(props.options) ? props.options : [];
      return h("label", { class: "auk-surface-field" }, [
        text(props.label, node.id),
        h("select", { value: text(props.value), onChange: (event: Event) => onAction?.({ surfaceId: state.surfaceId, nodeId: node.id, name: "change", input: { value: (event.currentTarget as HTMLSelectElement).value } }) }, options.map((option, index) => {
          const value = typeof option === "object" && option !== null && !Array.isArray(option)
            ? text((option as Record<string, JsonValue>).value, text((option as Record<string, JsonValue>).id, String(index)))
            : text(option, String(index));
          const label = typeof option === "object" && option !== null && !Array.isArray(option)
            ? text((option as Record<string, JsonValue>).label, value)
            : value;
          return h("option", { key: value + ":" + index, value }, label);
        })),
      ]);
    }
    case "Button": return h("button", { type: "button", onClick: () => onAction?.({ surfaceId: state.surfaceId, nodeId: node.id, name: text(props.action, "click"), ...(props.input === undefined ? {} : { input: props.input }) }) }, text(props.label, text(props.text, node.id)));
    case "Column": return h("div", { class: "auk-surface-column" }, children);
    case "Row": return h("div", { class: "auk-surface-row" }, children);
    case "Card": return h("section", { class: "auk-surface-card" }, children);
    case "Image": return h("figure", { class: "auk-surface-image", "aria-label": text(props.alt, node.id) }, h("span", text(props.alt, text(props.label, "Image"))));
    case "Divider": return h("hr");
    default: return h("div", { class: "auk-surface-unknown", "data-component": node.component }, children);
  }
}

export const SurfaceRenderer: DefineComponent<SurfaceRendererProps> = defineComponent({
  name: "AgentSurfaceRenderer",
  props: {
    state: { type: Object as PropType<SurfaceState>, required: true },
    onAction: Function as PropType<SurfaceRendererProps["onAction"]>,
    renderComponent: Function as PropType<SurfaceRendererProps["renderComponent"]>,
  },
  setup(props) {
    return () => h("section", { class: "auk-surface", "data-surface-id": props.state.surfaceId, "data-status": props.state.status }, [
      props.state.tree ? renderNode(props.state.tree, props.state, props.onAction, props.renderComponent) : null,
      props.state.error ? h("p", { role: "alert" }, props.state.error.message) : null,
    ]);
  },
});
