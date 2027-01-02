import { defineComponent, h, type DefineComponent, type PropType, type SlotsType, type VNode } from "vue";
import type { Entry } from "../core/index.js";
import { useCardSettings } from "./card-settings.js";
import { Markdown } from "./markdown.js";
import { ContentPartView, type RenderableContentPart } from "./content-part.js";
type MessageEntry = Extract<Entry, { kind: "message" }>;
type ResourcePart = RenderableContentPart;
type ContentSlot = (props: { entry: MessageEntry }) => VNode[];
const roles = { user: "You", assistant: "Assistant", system: "System" };
type MessageSlots = {
    default?: ContentSlot; avatar?: ContentSlot; actions?: ContentSlot;
    resource?: (props: { part: ResourcePart }) => VNode[];
  };

export const Message: DefineComponent<{ entry: MessageEntry; label?: string }> & (new () => { $slots: MessageSlots }) = defineComponent({
  name: "AgentMessage",
  props: {
    entry: { type: Object as PropType<MessageEntry>, required: true },
    label: String,
  },
  slots: Object as SlotsType<MessageSlots>,
  setup(props, { slots }) {
    const settings = useCardSettings();
    return () => {
      const { entry, label } = props;
      return h("article", {
        class: ["auk-message", "auk-" + entry.role], "data-phase": entry.phase,
        "data-variant": settings.value.appearance.messages,
      }, [
        h("header", [slots.avatar?.({ entry }), label ?? roles[entry.role]]),
        slots.default ? slots.default({ entry }) : h(Markdown, { text: entry.text }),
        ...(entry.parts ?? []).filter((part) => part.kind !== "text").map((part) =>
          h("div", { class: "auk-resource" }, [h(ContentPartView, {
            part,
            renderResource: (value: ResourcePart) => slots.resource?.({ part: value }),
          })]),
        ),
        slots.actions && h("div", { class: "auk-options" }, [slots.actions({ entry })]),
      ]);
    };
  },
});
