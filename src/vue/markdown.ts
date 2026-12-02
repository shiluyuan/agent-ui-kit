import { defineComponent, h, Fragment, type DefineComponent, type VNodeChild } from "vue";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import type { RootContent } from "hast";

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).freeze();

function link(value: unknown) {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value, "https://example.invalid");
    if (["http:", "https:", "mailto:"].includes(url.protocol)) return value;
  } catch { /* Incomplete links can occur while streaming. */ }
}

// Only Markdown-generated element properties are forwarded to the DOM.
function renderNode(node: RootContent): VNodeChild {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return null;
  const { tagName, properties } = node;
  if (tagName === "img") return h("span", String(properties.alt ?? ""));
  const attrs: Record<string, unknown> = {};
  if (tagName === "a") attrs.href = link(properties.href);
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
      const tree = parser.runSync(parser.parse(props.text));
      return h(Fragment, tree.children.map(renderNode));
    };
  },
});
