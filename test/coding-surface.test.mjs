import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSSRApp, h as vueH } from "vue";
import { renderToString } from "vue/server-renderer";
import {
  diffSummary,
  mergeCodingSurfaceLabels,
} from "../dist/core/index.js";
import {
  BrowserPanel as ReactBrowserPanel,
  DiffReviewPanel as ReactDiffReviewPanel,
  WorktreePanel as ReactWorktreePanel,
} from "../dist/react/index.js";
import {
  BrowserPanel as VueBrowserPanel,
  DiffReviewPanel as VueDiffReviewPanel,
  WorktreePanel as VueWorktreePanel,
} from "../dist/vue/index.js";

const worktree = {
  id: "wt-1",
  name: "Fix login flow",
  path: "/workspace/login",
  branch: "agent/fix-login",
  status: "running",
  agent: "codex",
  model: "gpt-5.6-luna",
  dirty: true,
};
const tab = {
  id: "tab-1",
  title: "Preview",
  url: "http://localhost:4173",
  status: "ready",
  embed: false,
};
const file = {
  id: "file-1",
  path: "src/login.ts",
  status: "modified",
  additions: 2,
  deletions: 1,
  hunks: [{
    id: "hunk-1",
    header: "@@ -1,2 +1,3 @@",
    lines: [
      { kind: "context", text: "const ready = true;" },
      { kind: "add", text: "export const login = ready;" },
      { kind: "remove", text: "export const login = false;" },
    ],
  }],
};

test("coding surface core helpers keep defaults and diff summaries stable", () => {
  assert.equal(diffSummary(file), "2 additions, 1 deletions");
  assert.equal(mergeCodingSurfaceLabels({ review: "Inspect" }).review, "Inspect");
  assert.equal(mergeCodingSurfaceLabels().browser, "Browser");
});

test("React coding surfaces render worktrees, browser controls, and diff review", () => {
  const worktreeHtml = renderToStaticMarkup(h(ReactWorktreePanel, { worktrees: [worktree], selectedId: worktree.id }));
  const browserHtml = renderToStaticMarkup(h(ReactBrowserPanel, { tab, onOpenExternal: () => {} }));
  const diffHtml = renderToStaticMarkup(h(ReactDiffReviewPanel, { files: [file] }));
  assert.match(worktreeHtml, /Fix login flow/);
  assert.match(worktreeHtml, /agent\/fix-login/);
  assert.match(browserHtml, /Open externally/);
  assert.match(diffHtml, /src\/login\.ts/);
  assert.match(diffHtml, /data-line-kind="add"/);
});

test("Vue coding surfaces render the same controlled presentation", async () => {
  const worktreeHtml = await renderToString(createSSRApp(VueWorktreePanel, { worktrees: [worktree], selectedId: worktree.id }));
  const browserHtml = await renderToString(createSSRApp(VueBrowserPanel, { tab }));
  const diffHtml = await renderToString(createSSRApp(VueDiffReviewPanel, { files: [file] }));
  assert.match(worktreeHtml, /Fix login flow/);
  assert.match(browserHtml, /Open externally/);
  assert.match(diffHtml, /src\/login\.ts/);
});
