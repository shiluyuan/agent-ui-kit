import { defineComponent, h, type DefineComponent, type SlotsType, type VNode } from "vue";
import { useCardSettings } from "./card-settings.js";

type Region = () => VNode[];
type ShellSlots = {
    default?: Region; sidebar?: Region; inspector?: Region;
    welcome?: Region; toolbar?: Region; composer?: Region;
  };

export const AgentShell: DefineComponent<{
  empty?: boolean;
  sidebarLabel?: string;
  inspectorLabel?: string;
}> & (new () => { $slots: ShellSlots }) = defineComponent({
  name: "AgentShell",
  props: {
    empty: Boolean,
    sidebarLabel: { type: String, default: "Sessions" },
    inspectorLabel: { type: String, default: "Inspector" },
  },
  slots: Object as SlotsType<ShellSlots>,
  setup(props, { slots }) {
    const settings = useCardSettings();
    return () => {
      const { layout, surface, composer } = settings.value.appearance;
      return h("div", { class: "auk-shell" }, [
        h("div", {
          class: "auk-shell-grid", "data-layout": layout, "data-surface": surface,
          "data-composer": composer, "data-empty": props.empty || undefined,
        }, [
          slots.sidebar && h("details", { class: "auk-panel auk-sidebar", open: true }, [
            h("summary", props.sidebarLabel), slots.sidebar(),
          ]),
          h("div", { class: "auk-shell-main" }, [
            props.empty && slots.welcome?.(),
            slots.default?.(),
            (slots.toolbar || slots.composer) && h("div", { class: "auk-dock" }, [
              slots.toolbar && h("div", { class: "auk-options" }, [slots.toolbar()]),
              slots.composer?.(),
            ]),
          ]),
          slots.inspector && h("details", { class: "auk-panel auk-inspector", open: true }, [
            h("summary", props.inspectorLabel), slots.inspector(),
          ]),
        ]),
      ]);
    };
  },
});
