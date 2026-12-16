import { defineComponent, h, Fragment, type DefineComponent, type VNodeChild } from "vue";
import type { RootContent } from "hast";
import { parseMarkdown } from "../dom/markdown.js";

// Only Markdown-generated element properties are forwarded to the DOM.
function renderNode(node: RootContent): VNodeChild {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return null;
  const { tagName, properties } = node;
  const attrs: Record<string, unknown> = {};
  if (tagName === "a") attrs.href = properties.href;
  if (tagName === "input") return h("input", { type: "checkbox", checked: !!properties.checked, disabled: true });
  for (const key of ["title", "align", "start", "id"]) {
    if (properties[key] !== undefined) attrs[key] = properties[key];
  }
  if (properties.className) attrs.class = properties.className;
  return h(tagName, attrs, node.children.map(renderNode));
}

export const Markdown: DefineComponent<{ text: string }> = defineComponent({
  name: "AgentMarkdown",
  props: { text: { type: String, required: true } },
  setup(props) {
    return () => {
      const tree = parseMarkdown(props.text);
      return h(Fragment, tree.children.map(renderNode));
    };
  },
});
