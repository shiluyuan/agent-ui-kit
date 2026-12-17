#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { copyPackage, copyWorker, readMember, versions } from "./archives.mjs";

const root = resolve(import.meta.dirname, "..");
const usage = `Usage: create-agent NEW_DIRECTORY [--template chat|sidebar|workspace]
  --kit PATH      UI Kit .tgz (default: pack the installed kit)
  --kernel PATH   Linux worker .tar.gz with a .sha256 file or SHA256SUMS
                  Otherwise set KERNEL_DIR before starting the project.
  --host PATH     Host SDK .tgz, required for workspace
  --client PATH   Kernel Node client .tgz, required for workspace`;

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
  const vendor = join(dest, "vendor");
  mkdirSync(vendor);
  const save = (path, bytes) => writeFileSync(join(dest, path), bytes);
  const json = (path, data) => save(path, JSON.stringify(data, null, 2) + "\n");
  const template = args.template;
  const workspace = template === "workspace";
  const folder = workspace ? "workspace" : "starter";
  const files = ["app.jsx", "style.css", "server.mjs"];
  if (!workspace) files.push("runtime.mjs", "workspace.jsx");
  const paths = files.map((file) => "examples/" + folder + "/" + file);
  if (!workspace) paths.push("examples/sqlite-host.mjs");
  const kit = copyPackage("kit", args.kit || installedKit(temp), vendor, [
    "dist/react/index.js",
    "dist/styles.css",
    ...paths,
  ]);
  const archives = { kit: kit.copy };
  if (workspace) {
    for (const key of ["host", "client"])
      archives[key] = copyPackage(key, args[key], vendor, ["index.mjs"]).copy;
  }
  if (args.kernel) archives.worker = copyWorker(args.kernel, vendor);

  // Read the same archive the new app will install. Never copy an arbitrary
  // examples directory, local credentials, state databases or node_modules.
  mkdirSync(join(dest, "examples", folder), { recursive: true });
  for (const path of paths) save(path, readMember(kit.path, "package/" + path));
  copyFileSync(join(import.meta.dirname, "start.mjs"), join(dest, "start.mjs"));
  const dependencies = {};
  for (const archive of Object.values(archives)) {
    if (archive.name)
      dependencies[archive.name] = "file:vendor/" + archive.filename;
  }
  for (const name of ["react", "react-dom", "esbuild"]) {
    const version = kit.pkg.devDependencies?.[name];
    if (!/^\d+\.\d+\.\d+$/.test(version))
      throw Error("Missing exact " + name + " version");
    dependencies[name] = version;
  }
  json("agent.json", { template, versions, archives });
  json("package.json", {
    name: "my-agent-" + template,
    private: true,
    type: "module",
    version: "0.1.0",
    engines: { node: ">=24.9.0" },
    scripts: {
      start: "node start.mjs",
      dev: "node start.mjs",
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
  const guide = workspace
    ? "多会话工作台使用 Host SDK 和单独安装的 Node 客户端。会话存储在本机，不要把工作目录或数据库提交到版本库。"
    : "主对话和文档侧栏共享会话。在页面内切换布局，或打开 [主对话](http://127.0.0.1:4180/) 与 [侧栏](http://127.0.0.1:4180/?mode=side)。只能同时执行一个任务。刷新后可恢复消息，进程重启后内存会话清空。";
  save(
    "README.md",
    `# Agent · ${template}

使用 Node.js 24.9+、npm 和 tar。${setup}

\`\`\`sh
npm install
npm run check:agent
npm start
\`\`\`

打开 [${template}](${url})。默认使用本地回显，不调用外部模型。端口冲突时使用 \`PORT=4181 npm start\`，相应修改地址中的端口。

${guide}

真实模型请先查阅 [引擎配置](node_modules/@shiluyuan/agent-ui-kit/docs/starter.md)，配置私有 KERNEL_DIR、KERNEL_CONFIG、KERNEL_BACKEND 和 KERNEL_MODEL。仅 npm run start:configured 会使用外部配置，调用前确认授权与费用。

从 [app.jsx](examples/${folder}/app.jsx) 修改界面和交互，从 [server.mjs](examples/${folder}/server.mjs) 修改服务端。示例仅供本机开发。开放给其他人之前，需实现真实账号鉴权、资源授权、数据隔离和限流。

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
      template: { type: "string", default: "chat" },
      kit: { type: "string" },
      kernel: { type: "string" },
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
    !["chat", "sidebar", "workspace"].includes(args.template)
  )
    throw Error(usage);
  if (
    args.template === "workspace"
      ? !args.host || !args.client
      : args.host || args.client
  )
    throw Error("Use --host and --client together with --template workspace.");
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
