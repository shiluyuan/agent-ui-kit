import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { build } from "esbuild";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const kernel = resolve(process.env.KERNEL_REPO ?? "../agent-kernel");
const { createKernelClient } = await import(
  pathToFileURL(join(kernel, "bindings/node/index.mjs"))
);
const binary =
  process.env.KERNEL_BIN ?? join(kernel, "target/release/agent-kernel");
const caps = ["stream", "callback-tools", "terminal-output"];
const source = await readFile(
  new URL("./fixtures-extensions.jsx", import.meta.url),
  "utf8",
);
const js = await build({
  stdin: { contents: source, loader: "jsx", resolveDir: process.cwd() },
  bundle: true,
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ["--no-sandbox"],
});
const dir = await mkdtemp(join(tmpdir(), "kit-ext-"));
try {
  const config = join(dir, "config.json");
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { react: dir, vue: dir },
      policies: {
        bot: {
          backends: ["bridge-v1"],
          bridgeAgents: ["desk"],
          workspaces: ["react", "vue"],
          capabilities: caps,
          extensionRegistry: join(dir, "extensions.json"),
        },
      },
      backends: {},
      bridgeAgents: {
        desk: {
          capabilities: caps,
          program: {
            command: process.execPath,
            args: [join(kernel, "test/fixtures/custom-bridge.mjs")],
          },
        },
      },
    }),
  );
  for (const framework of ["react", "vue"]) {
    const scope = { policyRef: "bot", workspaceRef: framework },
      query = { ...scope, backend: "bridge-v1", agentRef: "desk" };
    const botRef = "reviewer";
    const list = { ...query, botRef, includePrompts: true };
    let calls = 0;
    const open = () =>
      createKernelClient({
        binary,
        config,
        commitEvent: () => {},
        invokeTool: (req) => {
          assert.equal(req.tool, "lookup");
          calls++;
          return { status: "succeeded", output: "browser receipt" };
        },
      });
    const worker = await open(),
      page = await browser.newPage();
    try {
      await page.exposeFunction("mutate", async (rev, change) => {
        if (change.op === "register") {
          if (change.kind === "prompt") {
            change = {
              op: "put",
              definition: {
                id: "format",
                kind: "prompt",
                description: "Response format",
                parts: ["Browser prompt: ", { parameter: "language" }],
              },
            };
          } else {
            assert.equal(change.kind, "tool");
            change = {
              op: "put",
              definition: {
                id: "lookup",
                kind: "tool",
                description: "Lookup receipt",
                inputSchema: { type: "object" },
              },
            };
          }
        }
        if (change.op === "setBotDefaults") change.botRef = botRef;
        await worker.applyExtension(scope, rev, change);
        return worker.listExtensions(list);
      });
      await page.setContent('<main id="root"></main>');
      await page.addScriptTag({ content: js.outputFiles[0].text });
      await page.evaluate(
        ([f, c]) => window.mountExtensions(f, c),
        [framework, await worker.listExtensions(list)],
      );
      await page.getByText("Register tool").click();
      const tool = page.getByRole("group", { name: "lookup · tool" });
      const enabled = tool.getByLabel("Enabled"),
        use = tool.getByLabel("Use in this run");
      await use.waitFor();
      assert.equal(await use.isDisabled(), true);
      await enabled.click();
      await page.waitForFunction(
        () => document.querySelectorAll('input[type="checkbox"]')[0]?.checked,
      );
      await use.check();
      await page.getByText("Register prompt template").click();
      const prompt = page.getByRole("group", { name: "format · prompt" });
      await prompt.getByLabel("Enabled").click();
      await prompt.getByLabel("Use in this run").check();
      assert.equal(
        (await page.evaluate(() => window.previewSelection())).request,
        undefined,
      );
      await prompt.getByLabel("language").fill("中文");
      const selection = await page.evaluate(() => window.previewSelection());
      assert.deepEqual(selection.issues, []);
      for (const group of [tool, prompt]) {
        const checkbox = group.getByLabel("Use by default for this Bot");
        await checkbox.click();
        await group.locator("label").filter({ hasText: "Use by default for this Bot" })
          .locator("input:checked:enabled").waitFor();
        assert.equal(await checkbox.isChecked(), true);
      }
      const inherited = await page.evaluate(() => window.previewDefaults());
      assert.deepEqual(inherited.issues, []);
      assert.deepEqual(inherited.selected, ["lookup", "format"]);
      assert.ok(!Object.hasOwn(inherited.request, "extensions"));
      const spec = {
        ...query,
        executionId: "e",
        epoch: "1",
        runId: "r",
        sessionId: "s",
        input: "lookup",
        botRef,
        ...inherited.request,
        requiredCapabilities: [],
      };
      await worker.start(spec);
      assert.equal((await worker.completion).data.outcome, "succeeded");
      assert.equal(calls, 1);
      await enabled.click();
      await page.waitForFunction(
        () => document.querySelector("small")?.textContent === "disabled",
      );
      assert.equal(await use.isChecked(), false);
      assert.equal(await use.isDisabled(), true);
      const fresh = await open();
      try {
        await assert.rejects(fresh.start(spec), { kind: "revision_conflict" });
        const current = await fresh.listExtensions(list);
        await assert.rejects(
          fresh.start({ ...spec, extensionRevision: current.revision }),
          { kind: "extension_disabled" },
        );
      } finally {
        await fresh.close();
      }
      const saved = await worker.listExtensions(list);
      assert.deepEqual(saved.botDefaults, ["lookup", "format"]);
      const other = await worker.listExtensions({ ...list, botRef: "writer" });
      assert.deepEqual(other.botDefaults, []);
      assert.equal(calls, 1);
    } finally {
      await worker.close();
      await page.close();
    }
  }
  console.log(
    "PASS React and Vue registered and selected a tool and parameterized prompt, executed a callback and rejected stale or disabled selections.",
  );
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
