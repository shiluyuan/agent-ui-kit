// Single-user, loopback reference. To embed in an authenticated product replace
// authenticate() and choose workspaceRef/policyRef from the trusted owner.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { createKernelClient } from "@shiluyuan/agent-kernel-client";
import {
  createAgentHost,
  createHostApi,
  openSqliteStore,
} from "@shiluyuan/agent-host";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";

const root = process.env.KERNEL_DIR;
if (!root) throw Error("Missing KERNEL_DIR");
const binary = resolve(
  process.env.KERNEL_BIN ||
    join(
      root,
      existsSync(join(root, "bin/agent-kernel")) ? "bin" : "target/release",
      "agent-kernel",
    ),
);
if (!existsSync(binary)) throw Error("Missing Kernel worker");
const backend = process.env.KERNEL_BACKEND || "bridge-v1";
const echo = backend === "bridge-v1";
if (echo && process.env.KERNEL_CONFIG) throw Error("Select KERNEL_BACKEND");
if (
  !echo &&
  (!["dsh", "claude", "codex"].includes(backend) ||
    !process.env.KERNEL_CONFIG ||
    !existsSync(process.env.KERNEL_CONFIG))
)
  throw Error("Expected dsh, claude or codex and a private KERNEL_CONFIG");
const port = Number(process.env.PORT ?? 4180);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw Error("Invalid PORT");

const page = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent Studio · 工作台</title><link rel="stylesheet" href="/app.css">
</head><body><div id="root"></div><script defer src="/app.js"></script></body></html>`;
const assets = new Map([
  ["/", ["text/html", page]],
  ["/?mode=side", ["text/html", page]],
]);
const bundle = await build({
  entryPoints: [join(import.meta.dirname, "app.jsx")],
  jsx: "automatic",
  bundle: true,
  minify: true,
  write: false,
  outfile: "app.js",
  platform: "browser",
  target: "es2022",
});
for (const output of bundle.outputFiles) {
  const css = output.path.endsWith(".css");
  assets.set(css ? "/app.css" : "/app.js", [
    css ? "text/css" : "text/javascript",
    output.contents,
  ]);
}

process.umask(0o077);
const state = resolve(".agent-data");
if (!process.env.HOST_DB) await mkdir(state, { recursive: true, mode: 0o700 });
const store = await openSqliteStore(
  process.env.HOST_DB || join(state, backend + ".sqlite"),
);
const scratch = await mkdtemp(join(tmpdir(), "agent-workspace-"));
const config = echo
  ? join(scratch, "kernel.json")
  : resolve(process.env.KERNEL_CONFIG);
if (echo)
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { project: scratch },
      backends: {},
      policies: {
        default: {
          workspaces: ["project"],
          backends: [backend],
          bridgeAgents: ["echo"],
          capabilities: ["stream", "approval", "interaction"],
        },
      },
      bridgeAgents: {
        echo: {
          program: {
            command: process.execPath,
            args: [resolve(root, "examples/echo-bridge.mjs")],
          },
          capabilities: ["stream", "approval", "interaction"],
        },
      },
    }),
    { mode: 0o600 },
  );
const host = await createAgentHost({
  store,
  createClient: createKernelClient,
  configure: () => ({
    clientOptions: { binary, config, env: echo ? {} : process.env },
    execution: {
      backend,
      workspaceRef: "project",
      policyRef: "default",
      requiredCapabilities: echo ? ["stream"] : ["stream", "native-resume"],
      ...(echo
        ? { agentRef: "echo" }
        : { model: process.env.KERNEL_MODEL || undefined }),
    },
    resume: !echo,
  }),
  project(fact) {
    if (["message.completed", "message.delta"].includes(fact.type)) {
      const { role, text, messageId, phase } = fact.data;
      if (
        role !== "assistant" ||
        phase === "commentary" ||
        typeof text !== "string"
      )
        return [];
      return projectKernelEvent({ ...fact, data: { role, text, messageId } });
    }
    if (
      [
        "approval.requested",
        "approval.resolved",
        "approval.expired",
        "interaction.requested",
        "interaction.answered",
        "interaction.expired",
      ].includes(fact.type)
    )
      return projectKernelEvent(fact);
    return [];
  },
  onError() {
    console.error(
      "Agent execution interrupted. Check the local runtime and its permissions.",
    );
  },
});
const api = createHostApi({
  host,
  authenticate: () => "local",
  backend: echo ? "echo" : backend,
});
const server = createServer(async (req, res) => {
  const authority = "127.0.0.1:" + server.address()?.port;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'",
  );
  if (
    req.headers.host !== authority ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    ((req.method === "POST" || req.headers.origin) &&
      req.headers.origin !== "http://" + authority)
  )
    return res.writeHead(403).end();
  if (req.method === "GET" && assets.has(req.url)) {
    const [type, data] = assets.get(req.url);
    return res
      .writeHead(200, { "Content-Type": type + "; charset=utf-8" })
      .end(data);
  }
  return api(req, res);
});
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  const draining = new Promise((done) => server.close(done));
  server.closeAllConnections();
  await host.close();
  await draining;
  await store.close();
  await rm(scratch, { recursive: true, force: true });
}
server.once("error", async (error) => {
  console.error(error.code);
  process.exitCode = 1;
  await shutdown();
});
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
server.listen(port, "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + server.address().port),
);
