import { constants, existsSync } from "node:fs";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  createAgentHost,
  createWorkspaceApi,
  createWorkspaceContext,
  createWorkspaceService,
  createWorkspaceSupervisor,
  openSqliteStore,
} from "@shiluyuan/agent-host";
import {
  createKernelClient,
  createKernelTelemetry,
  createSessionContext,
} from "@shiluyuan/agent-kernel-client";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { projectPublicProcess } from "../../../examples/workspace/sessions/public-process.mjs";
import { dataset, summarize } from "../metrics.mjs";

const offline = Boolean(process.env.AGENT_DEMO_LOCAL_MODEL);
export const model = offline ? "qwen3-4b" : "deepseek-v4.1-flash";
const roles = [
  "数据分析师小蓝",
  "文案策划橘子",
  "产品经理 Nova",
  "研究助手芽芽",
  "设计伙伴桃桃",
  "开发助手 Pico",
];
const capabilities = ["stream", "system-prompt", "callback-tools"];
const systemPrompt = `你是一个简洁、严谨的中文助手。优先遵守用户指定的语言和格式。用 Markdown 加粗关键结论，不展示内部推理。
你可以只读分析内置的模拟数据《${dataset.name}》。涉及这份表、渠道投放、预算分配或 ROI 的数据问题，先调用 read_metrics 读取数据，再调用 summarize_metrics 核对各渠道和总体汇总，然后一次性作答。每个工具只调用一次，调用前不输出正文。日常问答、写作等无关问题直接回答。
分析时以本轮工具返回值为准，金额单位为元，ROI 按总营收除以总花费计算，不代表利润。没有依据的结论要明确说明。数据分析默认 100–155 字，分为两到三个短段落，不用表格。先给结论，用 Markdown 加粗关键数字，结合数据给可执行的建议，不复述工具调用。历史对话仅作参考。`;
const inputSchema = { type: "object", properties: {}, additionalProperties: false };
const tools = {
  read_metrics: {
    description:
      "读取内置渠道投放明细，返回日期、渠道、花费、营收、订单数。随后可调用 summarize_metrics。",
    inputSchema,
  },
  summarize_metrics: {
    description: "按渠道汇总已读取的明细并计算各渠道和整体 ROI，核对后再回答。",
    inputSchema,
  },
};

function allowTool({ tool, input }) {
  return (
    Object.hasOwn(tools, tool) &&
    input !== null &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    !Object.keys(input).length
  );
}

async function invokeTool({ tool }) {
  const { name, range, rows } = dataset;
  if (tool === "read_metrics") return { status: "succeeded", output: { name, range, rows } };
  if (tool === "summarize_metrics") {
    const channels = Array.from(new Set(rows.map((row) => row.channel)), (channel) => ({
      channel,
      ...summarize(rows.filter((row) => row.channel === channel)),
    }));
    return { status: "succeeded", output: { channels, totals: summarize(rows) } };
  }
  return { status: "denied" };
}

// The browser sees answer text, public progress and tool statuses only.
function project(fact) {
  if (["message.delta", "message.completed"].includes(fact.type)) {
    const { role, messageId, text, phase } = fact.data;
    return role === "assistant" && phase !== "commentary" && typeof text === "string"
      ? projectKernelEvent({ ...fact, data: { role, messageId, text } })
      : [];
  }
  return projectPublicProcess(fact);
}

const local = { ownerId: "local", actorId: "local" };
const actions = new Set([
  "listSessions",
  "readDirectoryChanges",
  "updateGroup",
  "pendingRequests",
  "updateSessionView",
  "markRead",
  "listQuestions",
  "readTurnWindow",
  "readRunDetails",
  "submitTurn",
  "getReceipt",
  "describeSession",
  "submitControl",
  "cancel",
  "delivery",
  "readRunMetrics",
  "listAnswerVersions",
  "regenerate",
  "branch",
]);
function authorize({ ownerId, actorId }, action) {
  return ownerId === local.ownerId && actorId === local.actorId && actions.has(action);
}

function authenticate(req) {
  const authority = "127.0.0.1:" + req.socket.localPort;
  if (
    req.socket.remoteAddress === "127.0.0.1" &&
    req.headers.host === authority &&
    req.headers.origin === "http://" + authority &&
    req.headers["sec-fetch-site"] !== "cross-site"
  )
    return local;
}

// Only names are written to worker.json. Values travel in the child process
// environment, never in command line arguments, execution history or a URL.
const inheritEnv = offline
  ? ["AGENT_DEMO_LOCAL_MODEL"]
  : [
      "OPENCODE_API_KEY",
      "AGENT_DEMO_SESSION",
      "NODE_USE_ENV_PROXY",
      "NODE_EXTRA_CA_CERTS",
      "HTTPS_PROXY",
      "https_proxy",
      "HTTP_PROXY",
      "http_proxy",
      "NO_PROXY",
      "no_proxy",
    ];

export async function createBackend() {
  const root = resolve(
    process.env.KERNEL_DIR ?? join(import.meta.dirname, "../../../../agent-kernel"),
  );
  const binary = resolve(
    process.env.KERNEL_BIN ??
      join(
        root,
        existsSync(join(root, "bin/agent-kernel")) ? "bin" : "target/release",
        "agent-kernel",
      ),
  );
  await access(binary, constants.X_OK).catch(() => {
    throw Error("Build agent-kernel or set KERNEL_BIN to the worker executable.");
  });
  if (offline) {
    const path = process.env.AGENT_DEMO_LOCAL_MODEL;
    if (!isAbsolute(path) || !existsSync(path))
      throw Error("Set AGENT_DEMO_LOCAL_MODEL to the absolute path of a local Qwen3 GGUF file.");
    try {
      import.meta.resolve("node-llama-cpp");
    } catch {
      throw Error("Install node-llama-cpp in demo/agent-demo first. See demo/agent-demo/README.md.");
    }
  }
  const env = Object.fromEntries(
    inheritEnv
      .filter((key) => key !== "AGENT_DEMO_SESSION" && process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  const dir = await mkdtemp(join(tmpdir(), "agent-demo-"));
  const config = join(dir, "worker.json");
  let store, host, service, closing;
  const close = () =>
    (closing ??= (async () => {
      host?.drain();
      try {
        await service?.close();
      } finally {
        try {
          await host?.close();
        } finally {
          await store?.close();
          await rm(dir, { recursive: true, force: true });
        }
      }
    })());

  try {
    const program = {
      command: process.execPath,
      args: [join(import.meta.dirname, offline ? "local.mjs" : "bridge.mjs")],
      inheritEnv,
    };
    const policy = {
      workspaces: ["project"],
      backends: ["bridge-v1"],
      bridgeAgents: ["agent-demo"],
      capabilities,
      tools,
    };
    await writeFile(
      config,
      JSON.stringify({
        workspaces: { project: dir },
        backends: {},
        policies: { local: policy },
        bridgeAgents: { "agent-demo": { program, capabilities } },
        timeoutSeconds: 120,
      }),
      { mode: 0o600 },
    );
    store = await openSqliteStore(join(dir, "sessions.sqlite"));
    const supervisor = createWorkspaceSupervisor({
      store,
      authorize,
      allowTool,
      createKernelTelemetry,
    });
    host = await createAgentHost({
      store,
      supervisor,
      createClient: createKernelClient,
      configure: ({ sessionId }) => ({
        clientOptions: { config, binary, env: { ...env, AGENT_DEMO_SESSION: sessionId } },
        execution: {
          model,
          systemPrompt:
            systemPrompt +
            "\n本次对话的身份是" +
            (roles[/^agent-demo-([0-5])-/.exec(sessionId)?.[1]] || roles[0]) +
            "。",
          backend: "bridge-v1",
          agentRef: "agent-demo",
          policyRef: "local",
          workspaceRef: "project",
          requiredCapabilities: capabilities,
          tools: Object.keys(tools).map((name) => ({ name, transport: "callback" })),
        },
      }),
      invokeTool,
      project,
    });
    const context = createWorkspaceContext({
      store,
      createSessionContext,
      authorize,
      memoryLimit: 0,
    });
    service = createWorkspaceService({ host, authorize, context, pollMs: 120 });
    const api = createWorkspaceApi({ service, authenticate });
    return {
      api,
      close,
      isConfigured: offline || Boolean(env.OPENCODE_API_KEY?.trim()),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
