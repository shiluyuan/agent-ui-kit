// Run after npm run build. Optionally set CAPABILITY_SHOTS to a screenshot directory.
import assert from "node:assert/strict";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { findBrowserExecutable } from "./browser-executable.mjs";

const kit = join(import.meta.dirname, "..");
const mounts = {
  react: `
    import { createElement as h } from "react";
    import { createRoot } from "react-dom/client";
    const root = createRoot(document.querySelector("main"));
    const render = props => root.render(h(AgentUI, { theme: "auto" }, h(CapabilityCenter, props)));
  `,
  vue: `
    import { createApp, h, shallowRef } from "vue";
    const current = shallowRef();
    const render = props => { current.value = props; };
    createApp(() => current.value && h(AgentUI, { theme: "auto" },
      () => h(CapabilityCenter, current.value))).mount("main");
  `,
};

async function bundle(framework) {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        import { AgentUI, CapabilityCenter, capabilityZhCN } from "@shiluyuan/agent-ui-kit/${framework}";
        import "@shiluyuan/agent-ui-kit/styles.css";
        ${mounts[framework]}
        window.mount = render;
        window.labels = capabilityZhCN;
      `,
      resolveDir: kit,
    },
    outdir: "test-dist",
    bundle: true,
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const asset = (ext) =>
    outputFiles.find((file) => file.path.endsWith(ext)).text;
  return { css: asset(".css"), js: asset(".js") };
}

// One host contract for both implementations. Reusing an id across kinds is intentional.
function mountHost() {
  const item = (kind, id, label, fields = {}) => ({
    kind,
    id,
    label,
    state: "ready",
    requires: [],
    issues: [],
    ...fields,
  });
  const scope = { botId: "reader", conversationId: "one", mode: "chat" };
  const report = {
    scope,
    revision: "r1",
    items: [
      item("runtime", "local", "本地工作区", { active: true }),
      item("model", "flash", "Flash", {
        active: true,
        description: "当前会话默认模型",
      }),
      item("skill", "digest", "整理读书笔记", {
        state: "blocked",
        description: "按作者和章节整理新摘录。",
        issues: [
          {
            state: "blocked",
            code: "missing-access",
            message: "需要先连接笔记服务。",
          },
        ],
        requires: [{ kind: "mcp", id: "notes" }],
      }),
      item("tool", "notes", "写入笔记", {
        state: "disabled",
        issues: [
          {
            state: "disabled",
            code: "readonly",
            message: "当前会话仅支持读取。",
          },
        ],
      }),
      item("mcp", "notes", "笔记服务", {
        state: "unavailable",
        issues: [
          {
            state: "unavailable",
            code: "offline",
            message: "连接超时，请检查本地服务。",
          },
        ],
      }),
    ],
  };
  const actions = (entry) =>
    entry.kind === "skill"
      ? [
          { id: "inspect", label: "检查连接" },
          { id: "edit", label: "编辑配置", disabled: true },
        ]
      : [];
  window.calls = [];
  function onAction({ kind, id }, action, revision) {
    window.calls.push({ kind, id, action, revision });
  }
  let props = { report, labels: window.labels, actions, onAction };
  window.update = (changes) => {
    props = { ...props, ...changes };
    window.mount(props);
  };
  window.update({});
  window.report = report;
}

async function exercise(page, framework) {
  const root = page.locator(".auk-capability-center");
  const rows = root.locator(".auk-capability-item");
  const search = root.getByRole("searchbox");
  const filters = root.getByRole("combobox");
  const skill = rows.and(root.locator('[data-kind="skill"]'));
  const summary = skill.locator("summary");
  const inspect = skill.getByRole("button", { name: "检查连接" });
  const edit = skill.getByRole("button", { name: "编辑配置" });
  const labels = await page.evaluate(() => window.labels);
  await root.getByRole("status").waitFor();
  assert.equal(await root.getAttribute("aria-label"), labels.title);
  assert.equal(await search.getAttribute("aria-label"), labels.search);
  assert.equal(await filters.count(), 2);
  assert.equal(await filters.nth(0).getAttribute("aria-label"), labels.kind);
  assert.equal(await filters.nth(1).getAttribute("aria-label"), labels.state);
  assert.equal(await rows.count(), 5);
  assert.equal(await root.locator(".auk-capability-active").count(), 2);
  assert.equal(
    await root
      .locator(".auk-capability-actions button:not([type=button])")
      .count(),
    0,
  );
  const issue = skill.getByText("需要先连接笔记服务。");
  assert(!(await issue.isVisible()));
  await summary.press("Enter");
  await issue.waitFor();
  await skill.getByText("MCP · 笔记服务 · 不可用", { exact: true }).waitFor();
  assert(await edit.isDisabled());
  await inspect.press("Enter");
  const intent = {
    kind: "skill",
    id: "digest",
    action: "inspect",
    revision: "r1",
  };
  assert.deepEqual(await page.evaluate(() => window.calls), [intent]);

  async function fit(width, theme) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    assert.equal(
      await page
        .locator(".auk")
        .evaluate((el) => getComputedStyle(el).colorScheme),
      theme,
    );
    assert.deepEqual(
      await root.evaluate((el) =>
        [
          document.documentElement,
          el,
          ...el.querySelectorAll("div, li, details, summary, button"),
        ]
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.className || node.tagName),
      ),
      [],
    );
    if (process.env.CAPABILITY_SHOTS)
      await root.screenshot({
        path: join(
          process.env.CAPABILITY_SHOTS,
          "capability-" + framework + "-" + width + "-" + theme + ".png",
        ),
      });
  }
  await fit(840, "light");
  await fit(320, "dark");
  await search.fill("  读书  ");
  assert.equal(await rows.count(), 1);
  assert.equal(await root.getByRole("status").innerText(), "1 / 5");
  assert(await issue.isVisible());
  await filters.nth(0).selectOption("skill");
  await filters.nth(1).selectOption("ready");
  await root.getByText(labels.noMatches).waitFor();
  assert.equal(await rows.count(), 0);
  await filters.nth(1).selectOption("blocked");
  await summary.click();
  await issue.waitFor();
  // A refresh in this scope keeps the open row, but the action must carry the new revision.
  await page.evaluate(() =>
    window.update({ report: { ...window.report, revision: "r2" }, busy: true }),
  );
  await root.locator('[data-action="inspect"]:disabled').waitFor();
  assert(await issue.isVisible());
  assert.equal(await rows.count(), 1);
  await page.evaluate(() => window.update({ busy: false }));
  await inspect.click();
  assert.deepEqual(await page.evaluate(() => window.calls), [
    intent,
    { ...intent, revision: "r2" },
  ]);

  await root.getByRole("button", { name: labels.reset }).press("Enter");
  assert(await search.evaluate((field) => field === document.activeElement));
  assert.equal(await search.inputValue(), "");
  assert.equal(await filters.nth(0).inputValue(), "");
  assert.equal(await filters.nth(1).inputValue(), "");
  assert.equal(await rows.count(), 5);
  await filters.nth(0).selectOption("tool");
  assert.match(await rows.innerText(), /写入笔记/);
  await filters.nth(0).selectOption("mcp");
  assert.match(await rows.innerText(), /笔记服务/);
  await filters.nth(0).selectOption("skill");
  await summary.click();
  await issue.waitFor();
  await search.fill("读书");
  await page.evaluate(() => {
    const { scope, items } = window.report;
    window.update({
      report: {
        scope: { ...scope, conversationId: "two" },
        revision: "r3",
        items: items.map((item) =>
          item.kind === "tool"
            ? { ...item, description: "<mark>示例</mark>" + "W".repeat(120) }
            : item,
        ),
      },
      onAction: undefined,
    });
  });
  await page.waitForFunction(
    () => document.querySelector('input[type="search"]').value === "",
  );
  assert.equal(await rows.count(), 5);
  assert.equal(await filters.nth(0).inputValue(), "");
  assert(!(await issue.isVisible()));
  assert.equal(await root.locator("mark, [data-action]:enabled").count(), 0);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  assert.equal(await page.evaluate(() => window.calls.length), 2);
  await page.evaluate(() =>
    window.update({
      labels: undefined,
      report: { ...window.report, items: [] },
    }),
  );
  await root.getByText("No capabilities in this scope.").waitFor();
  assert.equal(await search.getAttribute("aria-label"), "Search capabilities");
}

const executablePath = findBrowserExecutable(chromium);
if (!executablePath) throw new Error("No Chromium-compatible browser executable found");
const browser = await chromium.launch({
  executablePath,
});
try {
  for (const framework of Object.keys(mounts)) {
    const page = await browser.newPage({
      viewport: { width: 840, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    const { css, js } = await bundle(framework);
    await page.setContent(
      "<!doctype html><style>body{margin:0}</style><main></main>",
    );
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: js });
    await page.evaluate(mountHost);
    await exercise(page, framework);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "PASS",
      framework,
      "capability filtering, keyboard, refresh, revision, scope, busy, 320px and dark mode",
    );
  }
} finally {
  await browser.close();
}
