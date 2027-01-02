import { defineComponent, h, type DefineComponent, type PropType, type VNodeChild } from "vue";
import type { ContentPart } from "../core/index.js";

export type RenderableContentPart = Exclude<ContentPart, { kind: "text" }>;
export interface ContentPartProps {
  part: RenderableContentPart;
  renderResource?: (part: RenderableContentPart) => VNodeChild;
}

/** Safe default for rich message parts. Resource bytes and URLs remain Host-owned. */
export const ContentPartView: DefineComponent<ContentPartProps> = defineComponent({
  name: "AgentContentPart",
  props: {
    part: { type: Object as PropType<RenderableContentPart>, required: true },
    renderResource: Function as PropType<ContentPartProps["renderResource"]>,
  },
  setup(props) {
    return () => {
      const part = props.part;
      if (part.kind === "code")
        return h("pre", { class: "auk-content-part", "data-kind": "code", "data-language": part.language }, h("code", part.text));
      return h("figure", { class: "auk-content-part", "data-kind": part.kind }, [
        h("figcaption", part.label),
        part.mediaType ? h("small", part.mediaType) : null,
        part.kind === "image" && part.alt ? h("span", { class: "auk-sr-only" }, part.alt) : null,
        props.renderResource?.(part),
      ]);
    };
  },
});
