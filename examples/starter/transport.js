export async function post(path, data, signal) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!response.ok)
    throw Error(
      response.status === 409 ? "正在执行另一条消息" : "请求未被接受",
    );
  return response;
}

// Keep a partial UTF-8 line across reads. A network chunk is not an event boundary.
export async function consume(response, push) {
  const stream = response.body.pipeThrough(new TextDecoderStream());
  let pending = "",
    outcome;
  for await (const text of stream) {
    const lines = (pending + text).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      if (outcome) throw Error("执行结束后收到额外数据");
      const record = JSON.parse(line);
      if (record.event) {
        if (typeof __AGENT_INSPECT__ !== "undefined" && __AGENT_INSPECT__)
          window.agentInspect(record.event, "live");
        push(record.event);
      }
      if (record.outcome) outcome = record.outcome;
    }
  }
  if (!outcome || pending) throw Error("连接中断，请刷新后查看进度");
  return outcome;
}

// A 200 response only opens the stream. A matching journaled user message
// accepts the draft. Only that run's final answer can become an edit.
export async function consumeReply(response, input, push, onReceipt) {
  let runId, answer;
  const outcome = await consume(response, (event) => {
    push(event);
    if (event.type !== "message.completed") return;
    const { role, text, phase } = event.data;
    if (!runId && event.runId && role === "user" && text === input) {
      runId = event.runId;
      onReceipt();
    }
    if (
      runId &&
      event.runId === runId &&
      role === "assistant" &&
      (!phase || phase === "final_answer")
    )
      answer = text;
  });
  return { outcome, answer: outcome === "succeeded" ? answer : undefined };
}
