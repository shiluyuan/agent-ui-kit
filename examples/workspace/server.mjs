// Single-user, loopback reference. To embed in an authenticated product replace
// authenticate() and choose workspaceRef/policyRef from the trusted owner.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { studio } from "../studio.mjs";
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

const { assets, template } = await studio(import.meta.dirname, "workspace");

const team = template === "multi-agent";
const roles = {
  plan: "作为策划，明确目标、约束和优先级，给出可验收的里程碑。",
  build: "作为工程师，提出具体实现步骤、依赖和验证方法。",
  review: "作为评审，独立检查假设、风险与遗漏，并给出修正建议。",
};
process.umask(0o077);
const state = resolve(".agent-data");
if (!process.env.HOST_DB) await mkdir(state, { recursive: true, mode: 0o700 });
const store = await openSqliteStore(
  process.env.HOST_DB ||
    join(state, (team ? "team-" : "") + backend + ".sqlite"),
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
  configure: ({ sessionId }) => {
    // The browser selects a member, never the system prompt or runtime.
    const role = /^team_[a-f0-9-]{36}_(plan|build|review)$/.exec(
      sessionId,
    )?.[1];
    if (team && !role) return null;
    return {
      clientOptions: { binary, config, env: echo ? {} : process.env },
      execution: {
        backend,
        workspaceRef: "project",
        policyRef: "default",
        requiredCapabilities: echo
          ? ["stream"]
          : team
            ? ["stream", "native-resume", "system-prompt"]
            : ["stream", "native-resume"],
        ...(echo
          ? { agentRef: "echo" }
          : {
              model: process.env.KERNEL_MODEL || undefined,
              ...(team ? { systemPrompt: roles[role] } : {}),
            }),
      },
      resume: !echo,
    };
  },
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
  authenticate: () => (team ? "local-team" : "local"),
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
