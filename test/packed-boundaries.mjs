// node test/packed-boundaries.mjs /path/to/shiluyuan-agent-ui-kit-VERSION.tgz
// Run from a source checkout with TypeScript installed. Each host has a fresh lockfile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (!process.argv[2]) throw Error("Pass the UI Kit .tgz to verify");
const archive = resolve(process.argv[2]);
const compiler = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const name = "@shiluyuan/agent-ui-kit";

const hosts = [
  ["core"],
  ["react", "react@18.3.1", "react-dom@18.3.1", "@types/react@18", "@types/react-dom@18"],
  ["react", "react@19.2.0", "react-dom@19.2.0", "@types/react@19", "@types/react-dom@19"],
  ["vue", "vue@3.3.13", "@types/node@22"],
  ["vue", "vue@3.5.46", "@types/node@22"],
];

const shared = `
import {createConversation, type Entry} from "@shiluyuan/agent-ui-kit/core";
if (createConversation("host").sequence !== 0) throw Error("Unexpected state");
const entry: Entry = {
  id: "demo", key: "demo", runId: "r", createdAt: new Date().toISOString(),
  kind: "message", role: "assistant", text: "**ready**", status: "complete"
};
`;
const render = {
  core: "",
  react: `
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {AgentUI, Message} from "@shiluyuan/agent-ui-kit/react";
const html = renderToStaticMarkup(h(AgentUI, null, h(Message, {entry})));
if (!html.includes("<strong>ready</strong>")) throw Error(html);
`,
  vue: `
import {createSSRApp, h} from "vue";
import {renderToString} from "vue/server-renderer";
import {AgentUI, Message} from "@shiluyuan/agent-ui-kit/vue";
import {Markdown} from "@shiluyuan/agent-ui-kit/vue/markdown";
const html = await renderToString(createSSRApp({
  render: () => h(AgentUI, null, () => h(Message, {entry}, () => h(Markdown, {text: entry.text})))
}));
if (!html.includes("<strong>ready</strong>")) throw Error(html);
`,
};

for (const [kind, ...dependencies] of hosts) {
  const cwd = await mkdtemp(join(tmpdir(), "ui-consumer-"));
  const run = (command, args) => execFileSync(command, args, { cwd, stdio: "inherit" });
  const json = async path => JSON.parse(await readFile(join(cwd, path), "utf8"));
  try {
    await writeFile(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
    run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline",
      "--package-lock=true", archive, ...dependencies]);
    const { packages } = await json("package-lock.json");
    for (const framework of ["react", "react-dom", "@types/react", "vue"]) {
      const installed = Object.keys(packages).some(path => path.endsWith("node_modules/" + framework));
      assert.equal(installed, kind === (framework === "vue" ? "vue" : "react"),
        "Unexpected dependency on " + framework + " in " + kind);
    }
    const pkg = await json("node_modules/" + name + "/package.json");
    const imports = Object.keys(pkg.exports)
      .filter(key => key.startsWith("./adapters/") || (key === "." && kind === "react"))
      .map((key, i) => `import * as api${i} from "${name}${key.slice(1)}";
if (!Object.keys(api${i}).length) throw Error("Empty export ${key}");`)
      .join("\n");
    await writeFile(join(cwd, "host.mts"), imports + shared + render[kind]);
    run(process.execPath, [compiler, "--strict",
      "--target", "es2022", "--module", "nodenext", "--lib", "es2022,dom,dom.iterable", "host.mts"]);
    run(process.execPath, ["host.mjs"]);
    console.log("PASS isolated host", dependencies[0] ?? kind);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
}
