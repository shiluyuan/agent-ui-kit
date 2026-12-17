import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  Conversation,
  useComposerDraft,
  zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import { applyEvents, restoreCheckpoint } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
import { Workspace } from "./workspace.jsx";
import "./style.css";

async function post(path, data, signal) {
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
async function consume(response, push) {
  const stream = response.body.pipeThrough(new TextDecoderStream());
  let pending = "",
    outcome;
  for await (const text of stream) {
    const lines = (pending + text).split("\n");
    pending = lines.pop();
    for (const line of lines) {
      const record = JSON.parse(line);
      if (record.event) push(record.event);
      if (record.outcome) outcome = record.outcome;
    }
  }
  if (!outcome || pending) throw Error("连接中断，请刷新后查看进度");
  return outcome;
}

function App() {
  const [state, setState] = useState();
  const [engine, setEngine] = useState("");
  const draft = useComposerDraft();
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const area = useRef(),
    transcript = useRef(),
    controller = useRef();
  const follow = useRef(true);
  function restore(snapshot) {
    setState(restoreCheckpoint(snapshot.sessionId, snapshot.checkpoint));
    setEngine(snapshot.backend);
    setBusy(snapshot.busy);
  }
  async function sync() {
    const data = await (await fetch("/state")).json();
    restore(data);
    if (data.busy && !controller.current) setTimeout(reconnect, 400);
  }
  function reconnect() {
    return sync().catch(() => {
      setBusy(false);
      setNote("无法连接本地服务，请检查终端后刷新");
    });
  }
  useEffect(() => {
    reconnect();
  }, []);
  useEffect(() => {
    const box = transcript.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [state]);

  async function submit(event) {
    event.preventDefault();
    const input = draft.value.trim();
    if (
      !input ||
      busy ||
      resetting ||
      !state ||
      controller.current ||
      draft.isComposing()
    )
      return;
    const clearSentDraft = draft.captureClear();
    follow.current = true;
    setBusy(true);
    setNote("");
    const task = new AbortController();
    controller.current = task;
    try {
      const response = await post("/run", { input }, task.signal);
      const outcome = await consume(response, (event) => {
        // HTTP 200 only opens the stream. Wait for the journaled user message.
        if (event.type === "message.completed" && event.data.role === "user")
          clearSentDraft();
        setState((old) => applyEvents(old, [event]));
      });
      if (outcome !== "succeeded") setNote("执行未完成，请检查主机配置和权限");
    } catch (error) {
      setNote(task.signal.aborted ? "已请求停止" : error.message);
    } finally {
      controller.current = undefined;
      await reconnect();
      area.current?.focus();
    }
  }
  async function clear() {
    if (
      busy ||
      resetting ||
      draft.isComposing() ||
      !state?.entries.size ||
      !window.confirm("清除本地会话并重新开始？")
    )
      return;
    const clearOldDraft = draft.captureClear();
    setResetting(true);
    try {
      restore(await (await post("/reset", {})).json());
      setNote("");
      clearOldDraft();
      area.current?.focus();
    } catch (error) {
      setNote(error.message);
    } finally {
      setResetting(false);
    }
  }
  const echo = engine === "echo";
  const examples = echo
    ? ["你好，Agent", "试试 **Markdown**", "你好，世界 🌱"]
    : ["用三句话介绍自己", "拟一份新产品测试清单", "设计一个每周学习计划"];
  return (
    <AgentUI
      className="studio"
      theme="light"
      density="compact"
      preset="compact"
      labels={{ ...zhCN, assistant: echo ? "本地回显" : engine }}
    >
      <header className="bar">
        <span className="brand">
          <i aria-hidden="true">✳</i> Agent Studio
        </span>
        <span className="engine">{echo ? "本地回显" : engine || "连接中"}</span>
        <button
          className="reset"
          onClick={clear}
          disabled={busy || resetting || !state?.entries.size}
        >
          ＋ 新会话
        </button>
      </header>
      <Workspace
        input={area}
        busy={busy || resetting}
        draft={draft.value}
        setDraft={draft.update}
      >
        <main
          ref={transcript}
          onScroll={(e) => {
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            follow.current = scrollHeight - scrollTop - clientHeight < 64;
          }}
        >
          {state && !state.entries.size ? (
            <div className="welcome">
              <h1>{echo ? "发一条消息，试试本地回显" : "今天想做什么？"}</h1>
              <p>
                {echo
                  ? "Kernel 会原样返回你的输入。这个模式不会调用模型。"
                  : "回复由主机配置的引擎生成。当前示例只开放对话。"}
              </p>
              <div className="ideas">
                {examples.map((text) => (
                  <button
                    key={text}
                    onClick={() => {
                      draft.update(text);
                      area.current.focus();
                    }}
                  >
                    {text.replaceAll("**", "")}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            state && (
              <div className="history">
                <Conversation state={state} pageSize={60} />
              </div>
            )
          )}
        </main>
        <footer>
          <div role="status" aria-label="执行状态">
            {resetting ? "正在新建会话…" : note || (busy ? "正在执行…" : "")}
          </div>
          <form onSubmit={submit}>
            <textarea
              ref={area}
              autoFocus
              rows={2}
              maxLength={4000}
              {...draft.textareaProps}
              aria-label="消息"
              placeholder={echo ? "输入要回显的内容" : "输入消息"}
            />
            <div className="buttons">
              <span>Enter 发送 · Shift + Enter 换行</span>
              {busy ? (
                <button
                  type="button"
                  disabled={!controller.current}
                  onClick={() => controller.current?.abort()}
                >
                  停止
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!state || resetting || !draft.value.trim()}
                >
                  发送 ↑
                </button>
              )}
            </div>
          </form>
          <small>单人本地示例 · 服务退出后清除会话</small>
        </footer>
      </Workspace>
    </AgentUI>
  );
}
createRoot(document.getElementById("root")).render(<App />);
