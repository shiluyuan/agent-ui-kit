import type { Root, RootContent } from "hast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";

// Only Markdown-generated elements reach the renderers. Raw HTML stays disabled.
const parser = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).freeze();
const links = new Set(["http:", "https:", "mailto:"]);

function safeLink(value: unknown, extraSchemes: readonly string[]) {
  if (typeof value !== "string") return false;
  try {
    const { protocol } = new URL(value, "https://example.invalid");
    return links.has(protocol) || extraSchemes.includes(protocol);
  } catch {
    return false; // A streamed link can be incomplete.
  }
}

export function parseMarkdown(text: string, extraSchemes: readonly string[] = []): Root {
  const tree = parser.runSync(parser.parse(text));
  function prepare(node: RootContent) {
    if (node.type !== "element") return;
    if (node.tagName === "img") {
      // Showing alt text avoids fetching remote content when opening a transcript.
      node.tagName = "span";
      node.children = [{ type: "text", value: String(node.properties.alt ?? "") }];
      node.properties = {};
      return;
    }
    if (node.tagName === "a" && !safeLink(node.properties.href, extraSchemes))
      delete node.properties.href;
    node.children.forEach(prepare);
  }
  tree.children.forEach(prepare);
  return tree;
}
