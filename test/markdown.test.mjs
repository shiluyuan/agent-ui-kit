import assert from "node:assert/strict";
import test from "node:test";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";

test("Vue renders GFM nodes and treats untrusted HTML, links and images as inert content", async () => {
  const text = ["- [x] done", "- ~~old~~", "", "```js", "let x = 1", "```", "",
    "[docs](/guide) [invalid](javascript:alert) ![chart](https://example.org/x.png)",
    "", "<iframe src='/x'></iframe>", "", "|A|B|", "|---|---|", "|1|2|"].join("\n");
  const html = await renderToString(createSSRApp({render: () => h(Markdown, { text })}));
  for (const pattern of [/<table>/, /<td>2<\/td>/, /<del>old/, /<code class="language-js">/,
    /type="checkbox"[^>]*disabled/, /href="\/guide"/, />chart<\/span>/]) assert.match(html, pattern);
  assert.doesNotMatch(html, /<iframe|<img|javascript:|example\.org/);
});
