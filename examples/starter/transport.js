export async function post(path, data, signal) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!response.ok)
    throw Error(
      response.status === 429
        ? "模型仍在限流，草稿已保留"
        : response.status === 409
          ? "会话已更新或正在执行，请核对后重试"
          : "请求未被接受",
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

// Only an explicit stop cancels a durable run. A lost stream is recovered by
// reading the committed snapshot, never by posting the prompt a second time.
export function scoped(view) {
  return view ? { sessionId: view.sessionId, revision: view.revision } : {};
}
export function requestFor(view, input, task) {
  if (!view) return { input };
  task.request = crypto.randomUUID();
  return { ...scoped(view), input, request: task.request };
}
export async function stopRun(view, task) {
  if (!view) return task?.abort();
  const request = task?.request ?? view.activeRequest;
  if (!request) return;
  try {
    await post("/stop", { request });
  } catch (error) {
    const snapshot = await (await fetch("/state")).json();
    if (snapshot.single?.activeRequest === request)
      await post("/stop", { request });
    else if (!snapshot.busy && task) throw error;
  }
}
export function snapshotReader(restore, offline) {
  let generation = 0,
    timer,
    attempt = 0,
    active;
  const cancel = () => {
    generation++;
    clearTimeout(timer);
    active?.abort();
  };
  const read = async () => {
    cancel();
    const current = generation;
    active = new AbortController();
    try {
      const response = await fetch("/state", {
        signal: AbortSignal.any([active.signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (current !== generation) return;
      restore(data, attempt > 0);
      attempt = 0;
      if (data.busy) timer = setTimeout(read, 400);
    } catch {
      if (current !== generation) return;
      offline();
      timer = setTimeout(
        read,
        Math.min(5000, 400 * 2 ** Math.min(4, attempt++)),
      );
    }
  };
  return { read, cancel };
}

export function failureNote(code, retryAt) {
  if (retryAt > Date.now())
    return (
      "模型用量受限，" +
      new Date(retryAt).toLocaleString("zh-CN", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }) +
      " 后可重试"
    );

  return (
    {
      AUTH: "模型鉴权失败，请检查服务端配置",
      QUOTA: "模型额度不足，请检查订阅",
      RATE_LIMIT: "模型服务暂时限流，请稍后重试",
      UNCLASSIFIED_LIMIT: "模型服务限制了请求，请核对额度或稍后重试",
      CONTEXT_WINDOW_EXCEEDED: "上下文过长，请缩短输入或新建会话",
      TIMEOUT: "模型响应超时，请核对会话后重试",
    }[code] ?? "模型未完成回复，请核对配置和连接"
  );
}
