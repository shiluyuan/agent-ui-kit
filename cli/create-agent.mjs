#!/usr/bin/env node
import {
  exportAgentDesign,
  importAgentDesign,
} from "../dist/core/agent-design.js";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  copyPackage,
  copyWorker,
  readMember,
  kernelCandidate,
  versions as stable,
} from "./archives.mjs";

const root = resolve(import.meta.dirname, "..");
const guides = {
  chat: "发送一条消息，在主对话和文档侧栏之间切换，检查会话是否连续。",
  sidebar:
    "选中文字，点击「引用选区」，检查草稿并发送。切换到主对话可以继续同一会话。",
  floating: "点击右下角的按钮打开助手。收起后再打开，检查会话是否保留。",
  copilot:
    "选中文字，点击「改写选区」，输入要求并发送。回显模式下请手动编辑预览，再应用修改或放弃。",
  workspace:
    "创建两个会话，分别发送消息。切换会话并重启服务，检查各自的历史记录。",
  "multi-agent":
    "勾选策划、工程或评审，向所选成员发送问题。成员各自保存会话历史，使用真实模型时每位成员会单独发起请求。请为角色提示词在服务端策略中启用 system-prompt。",
};
const templates = Object.keys(guides);
const hosted = ["workspace", "multi-agent"];
const frameworks = ["react", "vue"];
const usage = `Usage: create-agent NEW_DIRECTORY [options]
  --template      ${templates.join("|")} (default: chat)
  --framework     ${frameworks.join("|")} (default: react)
  --design FILE   Apply exported agent-design.json to the generated app
  --kit PATH      UI Kit .tgz (default: pack the installed kit)
  --kernel-rc     Use Worker ${kernelCandidate.worker}, Client ${kernelCandidate.client} and Host ${kernelCandidate.host}
  --kernel PATH   Linux worker .tar.gz with a .sha256 file or SHA256SUMS
                  Otherwise set KERNEL_DIR before starting the project.
  --durable       Single-agent SQLite sessions, requires --host and --client
  --host PATH     Host SDK .tgz, required for workspace and multi-agent
  --client PATH   Kernel Node client .tgz, required for workspace and multi-agent`;

function templateFiles(template, framework) {
  const folder = hosted.includes(template) ? "workspace" : "starter";
  const vue = framework === "vue";
  const team = template === "multi-agent";
  const entries = team
    ? { react: "team-react.jsx", vue: "team-vue.js" }
    : { react: "app.jsx", vue: "vue-app.js" };
  const entry = entries[framework];
  const files = [
    entry,
    "server.mjs",
    "transport.js",
    team ? "team.css" : "style.css",
  ];
  if (team) files.push("team.js", "team-view.js");
  if (folder === "workspace" && vue) files.push("vue-conversation.js");
  if (folder === "starter")
    files.push(
      "runtime.mjs",
      "copilot.js",
      vue ? "vue-editor.js" : "workspace.jsx",
    );
  const paths = [
    ...files.map((file) => "examples/" + folder + "/" + file),
    "examples/studio.mjs",
    "examples/design.js",
    "examples/agent-design.json",
    "examples/observe.js",
    "examples/devtools/index.js",
    "examples/devtools/trace.js",
    "examples/devtools/style.css",
  ];
  if (folder === "starter") paths.push("examples/sqlite-host.mjs");
  return { folder, entry, paths };
}

function installedKit(temp) {
  const [result] = JSON.parse(
    execFileSync(
      "npm",
      [
        "pack",
        "--ignore-scripts",
        "--offline",
        "--json",
        "--pack-destination",
        temp,
        root,
      ],
      { cwd: temp, encoding: "utf8" },
    ),
  );
  return join(temp, basename(result.filename));
}

function generate(dest, args, temp) {
  const versions = args["kernel-rc"] ? kernelCandidate : stable;
  const vendor = join(dest, "vendor");
  mkdirSync(vendor);
  const save = (path, bytes) => writeFileSync(join(dest, path), bytes);
  const json = (path, data) => save(path, JSON.stringify(data, null, 2) + "\n");
  const { template, framework } = args;
  const { folder, entry, paths } = templateFiles(template, framework);
  const kit = copyPackage(
    "kit",
    args.kit || installedKit(temp),
    vendor,
    ["dist/" + framework + "/index.js", "dist/styles.css", ...paths],
    versions,
  );
  const archives = { kit: kit.copy };
  if (hosted.includes(template) || args.durable) {
    for (const key of ["host", "client"])
      archives[key] = copyPackage(
        key,
        args[key],
        vendor,
        ["dist/index.mjs"],
        versions,
      ).copy;
  }
  if (args.kernel) archives.worker = copyWorker(args.kernel, vendor, versions);

  // Read the same archive the new app will install. Never copy an arbitrary
  // examples directory, local credentials, state databases or node_modules.
  for (const path of paths) {
    mkdirSync(join(dest, dirname(path)), { recursive: true });
    save(path, readMember(kit.path, "package/" + path));
  }
  if (args.design) save("examples/agent-design.json", args.design);
  copyFileSync(join(import.meta.dirname, "start.mjs"), join(dest, "start.mjs"));
  const dependencies = {};
  for (const archive of Object.values(archives)) {
    if (archive.name)
      dependencies[archive.name] = "file:vendor/" + archive.filename;
  }
  const ui = framework === "react" ? ["react", "react-dom"] : ["vue"];
  for (const name of [...ui, "esbuild"]) {
    const version = kit.pkg.devDependencies?.[name];
    if (!/^\d+\.\d+\.\d+$/.test(version))
      throw Error("Missing exact " + name + " version");
    dependencies[name] = version;
  }
  json("agent.json", {
    template,
    framework,
    versions,
    archives,
    ...(args.durable && { durable: true }),
  });
  json("package.json", {
    name: "my-agent-" + template,
    private: true,
    type: "module",
    version: "0.1.0",
    engines: { node: ">=24.9.0" },
    scripts: {
      start: "node start.mjs",
      dev: "node start.mjs",
      "dev:inspect": "node start.mjs --inspect",
      "check:agent": "node start.mjs --check",
      "start:configured": "node start.mjs --configured",
    },
    dependencies,
  });
  save(
    ".gitignore",
    "node_modules/\n.env*\n.npmrc\n*.local\n*.key\n*.pem\n.agent-data/\n*.sqlite*\n",
  );
  const url =
    "http://127.0.0.1:4180/" + (template === "sidebar" ? "?mode=side" : "");
  const setup = args.kernel
    ? "启动时会校验归档并临时解压随附的 Linux worker。"
    : "先将 KERNEL_DIR 指向解压后的 Kernel 发行目录，可用 KERNEL_BIN 另指定二进制文件。";
  const storage = args.durable
    ? "单 Agent 持久会话已开启。历史和记忆保存在 .agent-data/，本地回显与外部模型分开。编辑重发会先创建分支，核对草稿后再发送。详见 node_modules/@shiluyuan/agent-ui-kit/docs/single-agent.md。"
    : hosted.includes(template)
      ? "Host SDK 使用本机 SQLite 保存会话。不要把工作目录或数据库提交到版本库。"
      : "同一时间只能执行一个任务。刷新页面可恢复消息，进程重启后内存会话清空。";
  save(
    "README.md",
    `# Agent · ${template} · ${framework === "vue" ? "Vue 3" : "React"}

使用 Node.js 24.9+、npm 和 tar。${setup}

\`\`\`sh
npm install
npm run check:agent
npm start
\`\`\`

打开 [${template}](${url})。默认使用本地回显，不调用外部模型。端口冲突时使用 \`PORT=4181 npm start\`，相应修改地址中的端口。

${guides[template]}${storage}

停止服务后执行 \`npm run dev:inspect\`，点击右侧「调试」查看[事件与耗时](node_modules/@shiluyuan/agent-ui-kit/docs/devtools.md)。仅本次本地回显启用调试，用 \`npm start\` 重新启动即可关闭。

真实模型请先查阅 [引擎配置](node_modules/@shiluyuan/agent-ui-kit/docs/starter.md)，配置私有 KERNEL_DIR、KERNEL_CONFIG、KERNEL_BACKEND 和 KERNEL_MODEL。仅 npm run start:configured 会使用外部配置，调用前确认授权与费用。

从 [${entry}](examples/${folder}/${entry}) 修改界面和交互，从 [server.mjs](examples/${folder}/server.mjs) 修改服务端。示例仅供本机开发。开放给其他人之前，需实现真实账号鉴权、资源授权、数据隔离和限流。

[agent.json](agent.json) 记录版本组合和本地归档摘要。首次安装后将生成的 package-lock.json、agent.json 及 vendor 目录一并保存到自己的私有仓库。后续换机器执行 \`npm ci\`。升级时从新目录生成并比较变更，保留可回滚的版本。
`,
  );
  return url;
}

function main() {
  const { values: args, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      durable: { type: "boolean" },
      template: { type: "string", default: "chat" },
      framework: { type: "string", default: "react" },
      design: { type: "string" },
      kit: { type: "string" },
      kernel: { type: "string" },
      "kernel-rc": { type: "boolean" },
      host: { type: "string" },
      client: { type: "string" },
    },
  });
  if (args.help) return console.log(usage);
  if (
    Object.values(args).some(
      (value) => typeof value === "string" && !value.trim(),
    )
  )
    throw Error(usage);
  if (
    positionals.length !== 1 ||
    !positionals[0].trim() ||
    !templates.includes(args.template) ||
    !frameworks.includes(args.framework)
  )
    throw Error(usage);
  if (args.durable && hosted.includes(args.template))
    throw Error("Use --durable only for chat, sidebar, floating or copilot.");
  if (
    hosted.includes(args.template) || args.durable
      ? !args.host || !args.client
      : args.host || args.client
  )
    throw Error(
      "Use --host and --client together with --template workspace or multi-agent, or with --durable.",
    );
  if (args.design) {
    const raw = readFileSync(args.design, "utf8");
    if (Buffer.byteLength(raw) > 32768)
      throw RangeError("Design exceeds 32 KiB");
    args.design = exportAgentDesign(importAgentDesign(raw));
  }
  const dest = resolve(positionals[0]);
  const temp = mkdtempSync(join(tmpdir(), "create-agent-"));
  try {
    // Reserve the destination atomically. Never merge or remove an existing path.
    mkdirSync(dest);
    let url;
    try {
      url = generate(dest, args, temp);
    } catch (error) {
      rmSync(dest, { recursive: true, force: true });
      throw error;
    }
    console.log("Created", dest);
    console.log(
      "Run npm install, npm run check:agent and npm start in this directory.",
    );
    if (!args.kernel)
      console.log("Set KERNEL_DIR before checking or starting the project.");
    console.log("Open", url);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error("create-agent:", error.message);
  process.exitCode = 1;
}
