// One bridge process per Rust execution. Its stdout is exclusively bridge-v1.
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { sessionHeaders } from "@shiluyuan/agent-host";
import { classifyProviderFailure } from "@shiluyuan/agent-kernel-client";
import { EventSourceParserStream } from "eventsource-parser/stream";

const endpoint = "https://opencode.ai/inference/go/openai/v1/chat/completions";
const key = process.env.OPENCODE_API_KEY?.trim();
const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
const event = (type, data) => send({ op: "event", type, data });
const progress = (text) =>
  event("reasoning.completed", {
    messageId: randomUUID(),
    visibility: "public-summary",
    text,
  });
const end = (outcome) => send({ op: "end", outcome });

const errors = {
  GO_LIMIT: "OpenCode Go 用量已达上限",
  FREE_LIMIT: "免费用量已达上限",
  QUOTA: "模型服务额度不足",
  RATE_LIMIT: "模型请求过于频繁",
  UNCLASSIFIED_LIMIT: "模型服务限制了本次请求",
  AUTH: "模型服务拒绝访问，请检查密钥和权限",
  TIMEOUT: "模型服务响应超时",
  UNKNOWN_MODEL: "模型不可用",
  CONTEXT_WINDOW_EXCEEDED: "上下文过长",
  SERVER: "模型服务暂时不可用",
  INVALID_REQUEST: "模型请求未成功",
};

// Never echo a provider error, which may contain prompts or account metadata.
function reportFailure(error, status = 0, retryAfter = null) {
  const type = typeof error?.type === "string" ? error.type.slice(0, 128) : "";
  const message = typeof error?.message === "string" ? error.message.slice(0, 2048) : "";
  let code = classifyProviderFailure(status, { type, message });
  if (type === "GoUsageLimitError" || /go usage limit exceeded/i.test(message)) code = "GO_LIMIT";
  if (type === "FreeUsageLimitError" || /free usage limit exceeded/i.test(message))
    code = "FREE_LIMIT";
  const reason = errors[code] ?? errors.INVALID_REQUEST;
  const http = status ? "（HTTP " + status + "）" : "";
  const retry = /^\d{1,9}$/.test(retryAfter) ? "，请在 " + Number(retryAfter) + " 秒后重试" : "";
  progress(reason + http + retry + "。");
  return { finish: "error" };
}

async function readError(response) {
  try {
    const parts = [];
    let size = 0;
    for await (const part of response.body) {
      if ((size += part.length) > 8192) return;
      parts.push(part);
    }
    return JSON.parse(Buffer.concat(parts).toString()).error;
  } catch {
    // Missing, non-JSON and malformed bodies are classified by status alone.
  }
}

function recordUsage(model, usage) {
  const input = usage?.prompt_tokens;
  const output = usage?.completion_tokens;
  if (![input, output].every((n) => Number.isSafeInteger(n) && n >= 0)) return;
  event("usage.observed", {
    model,
    observationId: randomUUID(),
    revision: 1,
    scope: "request",
    mode: "snapshot",
    counts: { input: String(input), output: String(output) },
  });
}

// A step offers at most one tool. The model can answer without selecting it.
// Parse only public content and function fields, never forward provider traces.
async function step(model, messages, tool, signal) {
  const response = await fetch(endpoint, {
    method: "POST",
    signal,
    redirect: "error",
    headers: {
      authorization: "Bearer " + key,
      "content-type": "application/json",
      accept: "text/event-stream",
      ...sessionHeaders(endpoint, key, process.env.AGENT_DEMO_SESSION),
    },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      max_tokens: 2048,
      stream_options: { include_usage: true },
      thinking: { type: "disabled" },
      ...(tool
        ? {
            tools: [
              {
                type: "function",
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.inputSchema,
                },
              },
            ],
          }
        : {}),
    }),
  });
  if (!response.ok || !response.body) {
    return reportFailure(
      await readError(response),
      response.status,
      response.headers.get("retry-after"),
    );
  }

  const stream = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(
      new EventSourceParserStream({ maxBufferSize: 256 * 1024, onError: "terminate" }),
    );
  const message = { messageId: randomUUID(), role: "assistant" };
  const call = { id: "", type: "function", function: { name: "", arguments: "" } };
  let text = "",
    finish,
    usage,
    calling = false,
    size = 0;
  for await (const { data } of stream) {
    if (data.trim() === "[DONE]") break;
    if ((size += data.length) > 4 * 1024 * 1024) throw Error("Stream too large");
    const packet = JSON.parse(data);
    if (packet.error) return reportFailure(packet.error);
    usage = packet.usage ?? usage;
    const choice = packet.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? {};
    for (const part of delta.tool_calls ?? []) {
      if (!tool || (part.index ?? 0) !== 0) throw Error("Unexpected tool call");
      calling = true;
      call.id += part.id ?? "";
      call.function.name += part.function?.name ?? "";
      call.function.arguments += part.function?.arguments ?? "";
      if (
        call.id.length > 512 ||
        call.function.name.length > 64 ||
        call.function.arguments.length > 1024
      )
        throw Error("Tool call too large");
    }
    if (typeof delta.content === "string" && delta.content && !calling) {
      text += delta.content;
      if (text.length > 65536 || /<think(?:ing)?>|<reasoning>/i.test(text))
        throw Error("Invalid public content");
      event("message.delta", { ...message, text: delta.content });
    }
    finish = choice.finish_reason ?? finish;
  }
  recordUsage(model, usage);
  if (finish === "length") {
    event("diagnostic", {
      severity: "warning",
      code: "answer.incomplete.length",
      message: "Output limit",
    });
    return { finish };
  }
  if (calling) {
    if (finish !== "tool_calls" || !call.id || call.function.name !== tool.name)
      throw Error("Invalid tool request");
    return { finish, call, text };
  }
  if (finish !== "stop" || !text.trim()) throw Error("Incomplete answer");
  event("message.completed", { ...message, text });
  return { finish };
}

const replies = new Map();
async function invoke(call) {
  const tool = call.function.name;
  const input = JSON.parse(call.function.arguments || "{}");
  const requestId = randomUUID(),
    callId = randomUUID();
  const reply = new Promise((resolve) => replies.set(requestId, resolve));
  event("tool.started", { callId, name: tool });
  send({ op: "ask", kind: "tool", data: { requestId, callId, tool, input } });
  const result = await reply;
  replies.delete(requestId);
  const status = result?.status ?? "denied";
  event("tool.completed", { callId, status });
  if (status !== "succeeded") throw Error("Tool unavailable");
  const output = result.output;
  // Summaries are based on actual completed callbacks, not model reasoning.
  progress(
    tool === "read_metrics"
      ? `已读取「${output.name}」的 ${output.rows.length} 条记录，覆盖 ${output.range}。`
      : `已按 ${output.channels.length} 个渠道汇总，ROI 按总营收 ÷ 总花费计算。`,
  );
  return { role: "tool", tool_call_id: call.id, content: JSON.stringify(output) };
}

async function respond({ model, systemPrompt, callbackTools }, input) {
  send({ op: "accepted" });
  if (!key) {
    progress("请在服务端配置 OPENCODE_API_KEY 后重启。");
    return end("failed");
  }
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: input },
  ];
  const signal = AbortSignal.timeout(105000);
  for (const name of ["read_metrics", "summarize_metrics", null]) {
    const tool = callbackTools.find((item) => item.name === name);
    const { finish, call, text } = await step(model, messages, tool, signal);
    if (finish === "stop") return end("succeeded");
    if (finish === "length") return end("interrupted");
    if (!call) return end("failed");
    messages.push({ role: "assistant", content: text || null, tool_calls: [call] });
    messages.push(await invoke(call));
  }
  end("failed");
}

let prepared;
for await (const line of createInterface({ input: process.stdin })) {
  const frame = JSON.parse(line);
  if (frame.op === "prepare" && frame.version === 1) {
    prepared = frame;
    send({ op: "ready", version: 1, sessionId: randomUUID() });
  } else if (frame.op === "run" && prepared) {
    // Keep consuming the worker's reply frames while a tool invocation waits.
    respond(prepared, frame.input).catch(() => {
      progress("未能完成本轮请求，请检查模型连接或稍后重试。");
      end("failed");
    });
    prepared = undefined;
  } else if (frame.op === "reply") {
    replies.get(frame.id)?.(frame.data);
  }
}
