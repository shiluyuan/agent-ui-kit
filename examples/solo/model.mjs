// Fixed synthetic problem. The browser can neither supply prompts nor choose a destination.
export const model = "deepseek-v4.1-flash";
export const question =
  "请先让我选择统计日期，再汇总当天三个渠道的受理工单量。";
export const dataset = (date) => ({ date, values: [7, 11, 24] });
export const requestTool = {
  name: "select_period",
  description: "Ask the user to select a date and return the synthetic counts.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
};
const user = { id: "question", role: "user", content: question };
export function createProvider({ key, session }) {
  const live = !!key;
  async function chat(messages, first) {
    const response = await fetch(
      "https://opencode.ai/zen/go/v1/chat/completions",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(60000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + key,
          "x-opencode-session": session,
        },
        body: JSON.stringify({
          model,
          stream: false,
          max_tokens: 1024,
          thinking: { type: "disabled" },
          tools: [{ type: "function", function: requestTool }],
          messages: [
            {
              role: "system",
              content: first
                ? "Call select_period exactly once with {} to obtain the date and values. Do not answer yet."
                : "The tool result is synthetic. Add the values. Respond only with the numeric sum as digits, no punctuation.",
            },
            ...messages,
          ],
        }),
      },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(Error("OpenCode HTTP " + response.status), {
        status: response.status,
        retryAfter: response.headers.get("retry-after"),
      });
    }
    const json = await response.json(),
      message = json.choices?.[0]?.message,
      usage = json.usage;
    if (!message) throw Error("Missing model reply");
    const counts = usage
      ? [
          {
            model,
            provider: "opencode-go",
            inputTokens: usage.prompt_tokens,
            outputTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens,
            cachedInputTokens: usage.prompt_tokens_details?.cached_tokens,
            reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
          },
        ]
      : undefined;
    return { message, counts };
  }
  return {
    async start(threadId, runId) {
      const first = live
        ? await chat([{ role: "user", content: question }], true)
        : undefined;
      const list = first
        ? first.message.tool_calls
        : [
            {
              id: "pick-1",
              type: "function",
              function: { name: "select_period", arguments: "{}" },
            },
          ];
      if (
        list?.length !== 1 ||
        !list[0].id ||
        list[0].function.name !== "select_period" ||
        JSON.stringify(JSON.parse(list[0].function.arguments)) !== "{}"
      )
        throw Error("Expected one select_period call");
      const call = {
        id: list[0].id,
        type: "function",
        function: {
          name: "select_period",
          arguments: list[0].function.arguments,
        },
      };
      const ids = { threadId, runId },
        toolCallId = call.id;
      return {
        messages: [user, { id: "m1", role: "assistant", toolCalls: [call] }],
        events: [
          { type: "RUN_STARTED", ...ids, protocolVersion: "1.0" },
          {
            type: "TOOL_CALL_START",
            toolCallId,
            toolCallName: call.function.name,
            parentMessageId: "m1",
          },
          {
            type: "TOOL_CALL_ARGS",
            toolCallId,
            delta: call.function.arguments,
          },
          { type: "TOOL_CALL_END", toolCallId },
          {
            type: "RUN_FINISHED",
            ...ids,
            outcome: { type: "success", pendingToolCallIds: [toolCallId] },
            ...(first?.counts ? { usage: first.counts } : {}),
          },
        ],
      };
    },
    async finish(input) {
      const tool = input.messages.at(-1);
      if (tool.role !== "tool") throw Error("Missing tool message");
      const { threadId, runId } = input,
        ids = { threadId, runId };
      const result =
        live && !tool.error
          ? await chat(
              input.messages.map((m) =>
                m.role === "assistant"
                  ? { role: m.role, content: null, tool_calls: m.toolCalls }
                  : m.role === "tool"
                    ? {
                        role: m.role,
                        tool_call_id: m.toolCallId,
                        content: m.content,
                      }
                    : { role: m.role, content: m.content },
              ),
              false,
            )
          : undefined;
      const data = tool.error ? null : JSON.parse(tool.content);
      const total = data?.values.reduce((a, b) => a + b, 0);
      if (result && result.message.content?.trim() !== String(total))
        throw Error("Model sum mismatch");
      const answer = data
        ? result
          ? result.message.content.trim()
          : String(total)
        : "已取消，本次没有查询数据。";
      return {
        messages: [
          ...input.messages,
          { id: "m2", role: "assistant", content: answer },
        ],
        events: [
          { type: "RUN_STARTED", ...ids, protocolVersion: "1.0" },
          { type: "TEXT_MESSAGE_START", role: "assistant", messageId: "m2" },
          { type: "TEXT_MESSAGE_CONTENT", messageId: "m2", delta: answer },
          { type: "TEXT_MESSAGE_END", messageId: "m2" },
          {
            type: "RUN_FINISHED",
            ...ids,
            ...(result?.counts ? { usage: result.counts } : {}),
          },
        ],
      };
    },
  };
}
