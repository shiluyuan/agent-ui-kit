// Loopback sample. Identity and policies are server-owned. For a deployment,
// replace the local account, authorization and reference resolver together.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join, basename } from "node:path";
import { build } from "esbuild";
import {
  createAgentHost,
  createWorkspaceService,
  createWorkspaceContext,
  createWorkspaceApi,
  openSqliteStore,
} from "@shiluyuan/agent-host";
import { createKernelClient, createSessionContext } from "@shiluyuan/agent-kernel-client";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { projectPublicProcess } from "./public-process.mjs";

process.umask(0o077);
const framework = process.env.AGENT_FRAMEWORK ?? "react";
const live = process.argv[2] === "--configured";
const root = resolve(process.env.KERNEL_DIR ?? "../agent-kernel");
const binary = resolve(
  process.env.KERNEL_BIN ??
    join(
      root,
      existsSync(join(root, "bin/agent-kernel")) ? "bin" : "target/release",
      "agent-kernel",
    ),
);
const backend = live ? process.env.KERNEL_BACKEND : "bridge-v1";
const bridge = backend === "bridge-v1";
const memory =
  bridge && process.env.SESSION_CONTEXT === "1" && process.env.SESSION_MEMORY === "1";
const agentRef = live ? process.env.KERNEL_AGENT_REF : "echo";
if (!["react", "vue"].includes(framework) || !existsSync(binary))
  throw Error("Check AGENT_FRAMEWORK and KERNEL_BIN");
if (
  !["codex", "claude", "dsh", "bridge-v1"].includes(backend) ||
  (live && (!process.env.KERNEL_CONFIG || !process.env.KERNEL_MODEL || (bridge && !agentRef)))
)
  throw Error("Missing private engine configuration");
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>会话工作台</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js" defer></script></body></html>`;
const assets = new Map([["/", ["text/html", page]]]);
const bundle = await build({
  entryPoints: {
    app: join(import.meta.dirname, framework === "vue" ? "vue.js" : "react.jsx"),
  },
  define: {
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    __LOCAL_ECHO__: String(!live),
    __WORKSPACE_MEMORY__: String(memory),
  },
  outdir: "assets",
  bundle: true,
  write: false,
  minify: true,
  jsx: "automatic",
  target: "es2022",
});
for (const item of bundle.outputFiles)
  assets.set("/" + basename(item.path), [
    item.path.endsWith(".css") ? "text/css" : "text/javascript",
    item.contents,
  ]);
const dir = await mkdtemp(join(tmpdir(), "agent-sessions-"));
const config = live ? resolve(process.env.KERNEL_CONFIG) : join(dir, "worker.json");
if (!live)
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { project: dir },
      backends: {},
      policies: {
        default: {
          workspaces: ["project"],
          backends: ["bridge-v1"],
          bridgeAgents: ["echo"],
          capabilities: ["stream"],
        },
      },
      bridgeAgents: {
        echo: {
          program: {
            command: process.execPath,
            args: [join(root, "examples/echo-bridge.mjs")],
          },
          capabilities: ["stream"],
        },
      },
    }),
  );
const store = await openSqliteStore(process.env.HOST_DB || join(dir, "sessions.sqlite"));
const host = await createAgentHost({
  store,
  createClient: createKernelClient,
  configure: () => ({
    clientOptions: { config, binary, env: live ? process.env : {} },
    execution: {
      backend,
      policyRef: "default",
      workspaceRef: "project",
      requiredCapabilities: ["stream"],
      ...(bridge ? { agentRef } : {}),
      ...(live ? { model: process.env.KERNEL_MODEL } : {}),
    },
    resume: !bridge,
  }),
  project(fact) {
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
    if (!["message.completed", "message.delta"].includes(fact.type))
      return projectPublicProcess(fact);
    const { role, messageId, text, phase } = fact.data;
    return role === "assistant" && phase !== "commentary" && typeof text === "string"
      ? projectKernelEvent({ ...fact, data: { role, messageId, text } })
      : [];
  },
});
const identity = { ownerId: "local", actorId: "local" };
const authorize = (scope, action, body) =>
  scope.ownerId === "local" &&
  scope.actorId === "local" &&
  (memory || !["changeMemory", "listMemories", "recallMemories"].includes(action)) &&
  (action !== "createAnswerShare" || !body.recipientId || body.recipientId === "local");
const service = createWorkspaceService({
  host,
  authorize,
  ...(bridge && process.env.SESSION_CONTEXT === "1"
    ? {
        context: createWorkspaceContext({
          store,
          createSessionContext,
          authorize,
          memoryLimit: memory ? 8 : 0,
        }),
      }
    : {}),
  pollMs: 200,
});
const api = createWorkspaceApi({ service, authenticate: () => identity });
const server = createServer((req, res) => {
  const authority = "127.0.0.1:" + server.address().port;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'; base-uri 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (
    req.headers.host !== authority ||
    req.headers["sec-fetch-site"] === "cross-site" ||
    ((req.method === "POST" || req.headers.origin) &&
      req.headers.origin !== "http://" + authority)
  )
    return res.writeHead(403).end();
  if (req.method === "GET" && assets.has(req.url)) {
    const [type, data] = assets.get(req.url);
    return res.writeHead(200, { "Content-Type": type + "; charset=utf-8" }).end(data);
  }
  return api(req, res);
});
let closed = false;
async function close() {
  if (closed) return;
  closed = true;
  host.drain();
  server.close();
  server.closeAllConnections();
  await service.close();
  await host.close();
  await store.close();
  await rm(dir, { recursive: true, force: true });
}
process.once("SIGTERM", close);
process.once("SIGINT", close);
server.on("error", async (e) => {
  console.error(e.code);
  process.exitCode = 1;
  await close();
});
server.listen(Number(process.env.PORT ?? 4182), "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + server.address().port),
);
