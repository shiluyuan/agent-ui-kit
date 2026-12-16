import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { Message } from "@shiluyuan/agent-ui-kit/react";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";

const renderers = {
  React(text) {
    const entry = { kind: "message", role: "assistant", text, status: "complete" };
    return renderToStaticMarkup(createElement(Message, { entry }));
  },
  Vue(text) {
    return renderToString(createSSRApp({ render: () => h(Markdown, { text }) }));
  },
};

for (const [name, render] of Object.entries(renderers)) {
  test(name + " renders GFM but keeps HTML, unsafe links and remote images inert", async () => {
    const html = await render([
      "- [x] done", "- ~~old~~", "", "```js", "let x = 1", "```", "",
      "[docs](/guide) [invalid](javascript:alert) ![chart](https://example.org/x.png)",
      "", "<iframe src='/x'></iframe>", "", "|A|B|", "|---|---|", "|1|2|",
      "", "[mail](mailto:test@example.com) [invalid](data:text/plain,abc)",
      "", "**![<unsafe>](https://example.org/secret)**",
    ].join("\n"));
    for (const pattern of [
      /<table>/, /<td>2<\/td>/, /<del>old/, /<code class="language-js">/,
      /type="checkbox"[^>]*disabled/, /href="\/guide"/, />chart<\/span>/,
      /href="mailto:test@example.com"/, /&lt;unsafe&gt;/,
    ]) assert.match(html, pattern);
    assert.doesNotMatch(html, /<iframe|<img|<unsafe>|javascript:|data:text|example\.org/);
  });
}

test("React preserves chat links and accessible GFM footnotes", async () => {
  const html = renderers.React("[chat](xmpp:team@example.org) [^note]\n\n[^note]: More.");
  assert.match(html, /href="xmpp:team@example\.org"/);
  assert.match(html, /aria-describedby="footnote-label"/);
  assert.match(html, /id="user-content-fn-note"/);
});
