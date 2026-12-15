import { defineComponent, h, watch, type DefineComponent, type PropType, type SlotsType, type VNode } from "vue";
import { agentPanelView, type AgentPanelOptions } from "../core/agent-panel.js";
import { createPanelInteraction, panelIcon } from "../dom/agent-panel.js";

export type { AgentPanelLabels, AgentPanelMode, AgentPanelOptions } from "../core/agent-panel.js";
export type AgentPanelProps = AgentPanelOptions;
type PanelSlots = { default?: () => VNode[] };

export const AgentPanel: DefineComponent<AgentPanelProps> & (new () => { $slots: PanelSlots }) = defineComponent({
  name: "AgentPanel",
  props: {
    mode: { type: String as PropType<AgentPanelProps["mode"]>, required: true },
    onModeChange: Function as PropType<AgentPanelProps["onModeChange"]>,
    collapsed: Boolean,
    onCollapsedChange: Function as PropType<AgentPanelProps["onCollapsedChange"]>,
    sideWidth: Number,
    minSideWidth: Number,
    maxSideWidth: Number,
    onSideWidthChange: Function as PropType<AgentPanelProps["onSideWidthChange"]>,
    title: String,
    labels: Object as PropType<AgentPanelProps["labels"]>,
  },
  slots: Object as SlotsType<PanelSlots>,
  setup(props, { slots }) {
    const interaction = createPanelInteraction();
    watch(() => props.collapsed, (collapsed) => {
      if (!collapsed) interaction.afterExpand();
    }, { flush: "post" });

    return () => {
      const panel = agentPanelView(props);
      const divider = panel.resize && interaction.divider(panel.resize);
      return h("section", {
        class: "auk-agent-panel", "aria-label": panel.title,
        "data-mode": panel.mode, "data-collapsed": String(panel.collapsed), hidden: panel.hidden,
        style: panel.mode === "side" && !panel.collapsed ? { inlineSize: panel.width + "px" } : undefined,
      }, [
        panel.showBar && h("div", { class: "auk-agent-panel-bar" }, [
          h("strong", { title: panel.title }, panel.title),
          ...panel.controls.map(control => h("button", {
            key: control.key, type: "button", "data-action": control.action,
            title: control.label, "aria-label": control.label,
            "aria-expanded": control.key === "collapse" ? !panel.collapsed : undefined,
            onMousedown: interaction.beforeClick, onClick: control.request,
          }, [
            h("svg", { "aria-hidden": "true", width: 18, height: 18, viewBox: "0 0 24 24" }, [
              h("path", { d: panelIcon[control.action] }),
            ]),
          ])),
        ]),
        h("div", {
          class: "auk-agent-panel-body", hidden: panel.collapsed, onFocusout: interaction.onBodyBlur,
        }, slots.default?.()),
        divider && h("div", {
          class: "auk-agent-panel-divider", tabindex: 0, ...divider.attrs,
          onKeydown: divider.keydown, onPointerdown: divider.pointerdown,
          onPointermove: divider.pointermove, onPointerup: divider.finish,
          onPointercancel: divider.finish, onLostpointercapture: divider.finish,
        }),
      ]);
    };
  },
});
