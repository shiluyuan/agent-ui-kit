// Standalone local bridge-v1 provider for the Agent Demo. No HTTP or credentials.
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { isAbsolute } from "node:path";
import { getLlama, LlamaLogLevel, LlamaChatSession, QwenChatWrapper } from "node-llama-cpp";
import { availableParallelism } from "node:os";

const modelPath = process.env.AGENT_DEMO_LOCAL_MODEL;
const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
const event = (type, data) => send({ op: "event", type, data });
const progress = (text) =>
  event("reasoning.completed", {
    messageId: randomUUID(),
    visibility: "public-summary",
    text,
  });
const end = (outcome) => send({ op: "end", outcome });
const replies = new Map();

async function invoke(tools, tool) {
  if (!tools?.some((t) => t.name === tool)) throw Error("Tool unavailable");
  const requestId = randomUUID(),
    callId = randomUUID();
  const pending = new Promise((resolve) => replies.set(requestId, resolve));
  event("tool.started", { callId, name: tool });
  send({ op: "ask", kind: "tool", data: { requestId, callId, tool, input: {} } });
  const result = await pending;
  replies.delete(requestId);
  const status = result?.status ?? "denied";
  event("tool.completed", { callId, status });
  if (status !== "succeeded") throw Error("Tool unavailable");
  const { output } = result;
  progress(
    tool === "read_metrics"
      ? `已读取「${output.name}」的 ${output.rows.length} 条记录，覆盖 ${output.range}。`
      : `已按 ${output.channels.length} 个渠道汇总，ROI 按总营收 ÷ 总花费计算。`,
  );
  return output;
}

const dataQuery =
  /渠道|投放|预算|小红书|抖音|视频号|天猫|花费|营收|明细|ROI|订单|回报率|加投|增投|分配|复盘/i;
async function makePrompt({ callbackTools, systemPrompt }, input) {
  // The Rust bridge puts prior turns before this marker. Route on the current question.
  const query = input.split("Current user message:\n").at(-1);
  if (
    !dataQuery.test(query) &&
    !(dataQuery.test(input) && /前[一二两三四]|第[一二三四]|[万元]|上周/.test(query))
  ) {
    return { systemPrompt, input };
  }
  const sheet = await invoke(callbackTools, "read_metrics");
  const { channels, totals } = await invoke(callbackTools, "summarize_metrics");
  const ordered = [...channels].sort((a, b) => b.roi - a.roi);
  const row = ({ channel = "整体", spend, revenue, orders, roi }) =>
    `${channel}：花费${spend}元，营收${revenue}元，${orders}单，ROI ${roi}。`;
  const brief =
    /优先加|值得加|增投|加投|加预算|加码|怎么分|多给/.test(query) &&
    !/列表|表格|列出|代码|英文|翻译|一段|一句|营收|花费|成本|利润|每天|按日/.test(query);
  if (!brief)
    return {
      systemPrompt:
        "你是严谨的中文助手，结合本轮汇总的模拟数据回答问题。使用简练自然的中文，尊重用户格式。ROI是营收除以花费，不是利润。",
      input: `${input}\n\n上周模拟数据（${sheet.range}，按ROI降序）：\n${[row(totals), ...ordered.map(row)].join("\n")}`,
    };
  const money = query.match(/(\d+(?:\.\d+)?)\s*(万?)\s*元/);
  const budget = money ? Math.round(Number(money[1]) * (money[2] ? 10000 : 1)) : 0;
  const allocate = Number.isSafeInteger(budget) && budget > 1 && /前[两二2]/.test(query);
  // Supply candidate sums to reduce arithmetic mistakes. Qwen chooses the allocation.
  const options = allocate
    ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
        .map((n) => {
          const first = Math.round((budget * n) / 10);
          return first + "+" + (budget - first);
        })
        .join("、")
    : "";
  const facts = ordered.map((c) => `${c.channel} ROI ${c.roi}，${c.orders}单`).join("。");
  const mostOrders = [...channels].sort((a, b) => b.orders - a.orders)[0];
  const focus = allocate
    ? "首句按上轮建议优先给ROI高的渠道多分一点，写明两个渠道各分到多少元，合计必须等于新增预算。第二句解释为什么也要给订单量大的渠道留预算。第三句建议分批试投，一周后按新增投放的ROI调配余款。"
    : "首句直接推荐最值得加预算的渠道。第二句列出前两名各自的ROI、订单数，对比回报与规模，不计算倍数。第三句建议一周后按新增投放的ROI调整预算。";
  return {
    brief,
    systemPrompt: "你是投放分析师。只写三句自然的中文，约120字。不要标题。" + focus,
    input:
      `${input}\n\n上周模拟数据：${facts}。ROI最高：${ordered[0].channel}。订单最多：${mostOrders.channel}。` +
      (allocate
        ? `\n新增预算共${budget}元。${ordered[0].channel}+${ordered[1].channel}可选方案（元）：${options}。`
        : ""),
  };
}

async function respond(prepared, original) {
  send({ op: "accepted" });
  const { systemPrompt, input, brief } = await makePrompt(prepared, original);
  if (!modelPath || !isAbsolute(modelPath)) throw Error("Missing model path");
  const llama = await getLlama({
    gpu: false,
    build: "never",
    logLevel: LlamaLogLevel.disabled,
  });
  try {
    const model = await llama.loadModel({ modelPath, useMlock: false });
    const context = await model.createContext({
      contextSize: 2048,
      threads: Math.min(6, availableParallelism()),
    });
    const contextSequence = context.getSequence();
    const chat = new LlamaChatSession({
      contextSequence,
      systemPrompt,
      chatWrapper: new QwenChatWrapper({ thoughts: "discourage" }),
    });
    // Constrain only Markdown punctuation and paragraph breaks for short briefs.
    const grammar = brief
      ? await llama.createGrammar({
          grammar: String.raw`root ::= "**" sentence "。**\n\n" sentence "。\n\n" sentence "。"
sentence ::= [^\n\r*。！？<>]+`,
        })
      : undefined;
    const message = { role: "assistant", messageId: randomUUID() };
    const { stopReason, responseText } = await chat.promptWithMeta(input + " /no_think", {
      grammar,
      maxTokens: 240,
      temperature: 0,
      seed: 123,
      budgets: { thoughtTokens: 0 },
      onTextChunk(text) {
        if (text) event("message.delta", { ...message, text });
      },
    });
    const { usedInputTokens, usedOutputTokens } = contextSequence.tokenMeter;
    event("usage.observed", {
      model: "qwen3-4b",
      observationId: randomUUID(),
      revision: 1,
      scope: "request",
      mode: "snapshot",
      counts: { input: String(usedInputTokens), output: String(usedOutputTokens) },
    });
    if (stopReason === "maxTokens") {
      event("diagnostic", {
        severity: "warning",
        code: "answer.incomplete.length",
        message: "Output limit",
      });
      return end("interrupted");
    }
    if (!responseText.trim() || stopReason === "abort") throw Error("No response");
    event("message.completed", { ...message, text: responseText });
    end("succeeded");
  } finally {
    await llama.dispose();
  }
}

let prepared;
for await (const line of createInterface({ input: process.stdin })) {
  const frame = JSON.parse(line);
  if (frame.op === "prepare" && frame.version === 1) {
    prepared = frame;
    send({ op: "ready", version: 1, sessionId: randomUUID() });
  } else if (frame.op === "run" && prepared) {
    respond(prepared, frame.input).catch(() => {
      progress("本地 Qwen3 模型未能完成本轮请求。");
      end("failed");
    });
    prepared = undefined;
  } else if (frame.op === "reply") {
    replies.get(frame.id)?.(frame.data);
  }
}
