import { design } from "../design.js";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  TypographyEditor,
  useTypography,
  SingleAgentBar,
  Conversation,
  useComposerDraft,
  zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import {
  applyEvents,
  restoreCheckpoint,
  observeTypographyScroll,
} from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
import {
  Attachment,
  Suggestion,
  Workspace,
  useWorkspace,
} from "./workspace.jsx";
import { buildPrompt, proposalText } from "./copilot.js";
import {
  post,
  consumeReply,
  scoped,
  requestFor,
  stopRun,
  snapshotReader,
  failureNote,
} from "./transport.js";
import "./style.css";

function App() {
  const [state, setState] = useState();
  const [engine, setEngine] = useState("");
  const draft = useComposerDraft();
  const work = useWorkspace();
  const layout =
    document.documentElement.dataset.template === "floating"
      ? "floating"
      : work.mode === "side"
        ? "sidebar"
        : "chat";
  const reading = useTypography(
    "studio:" + layout,
    design?.ui.typography ?? layout,
  );
  const selection = work.rewrite?.selection;
  const input = selection
    ? buildPrompt(selection, draft.value)
    : draft.value.trim();
  const blocked =
    work.preview || work.stale || !draft.value.trim() || input.length > 4000;
  const [single, setSingle] = useState();
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const area = useRef(),
    transcript = useRef(),
    controller = useRef();
  const follow = useRef(true);
  function restore(snapshot) {
    if (snapshot.providerFailure || snapshot.single?.retryAt)
      setNote(failureNote(snapshot.providerFailure, snapshot.single?.retryAt));
    setState(restoreCheckpoint(snapshot.sessionId, snapshot.checkpoint));
    setEngine(snapshot.backend);
    setSingle(snapshot.single);
    setBusy(snapshot.busy);
  }
  const [reader] = useState(() =>
    snapshotReader(
      (data, recovered) => {
        restore(data);
        if (recovered) setNote("已重新连接，请核对上一条消息");
      },
      () => {
        setBusy(true);
        setNote("连接中断，正在重连…");
      },
    ),
  );
  const reconnect = reader.read;
  useEffect(() => {
    reconnect();
    return reader.cancel;
  }, [reader]);
  async function change(action, next) {
    if (resetting || busy || draft.isComposing()) return;
    const moving = ["switch", "new", "fork"].includes(action.type);
    if (moving && (draft.value || work.rewrite)) {
      setNote("请先发送或清空草稿及改写建议");
      return;
    }
    if (action.type === "forget" && !window.confirm("从此助手删除这条记忆？"))
      return;
    setResetting(true);
    try {
      const data = await (
        await post("/change", { ...scoped(single), action })
      ).json();
      restore(data);
      if (next !== undefined) {
        draft.update(next);
        area.current?.focus();
      }
      setNote(next ? "新分支已就绪，核对草稿后发送" : "");
    } catch (error) {
      setNote(error.message);
      await reconnect();
    } finally {
      setResetting(false);
    }
  }
  useEffect(() => {
    const box = transcript.current;
    if (box && work.visible)
      return observeTypographyScroll(box, { following: () => follow.current });
  }, [work.visible, work.mode, work.preview]);
  useEffect(() => {
    const box = transcript.current;
    if (box && follow.current && work.visible) box.scrollTop = box.scrollHeight;
  }, [state, work.visible, work.preview]);

  async function submit(event) {
    event.preventDefault();
    if (
      blocked ||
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
      const response = await post(
        "/run",
        requestFor(single, input, task),
        task.signal,
      );
      const { outcome, answer } = await consumeReply(
        response,
        input,
        (event) => setState((old) => applyEvents(old, [event])),
        clearSentDraft,
      );
      if (outcome === "cancelled") setNote("已停止");
      else if (outcome !== "succeeded")
        setNote("执行未完成，请检查主机配置和权限");
      else if (selection && !task.signal.aborted) {
        if (!answer?.trim()) setNote("没有可预览的建议，请重试");
        else
          work.setRewrite({
            selection,
            // The echo service returns the prompt. Never paste it into the document.
            replacement: echo ? selection.original : proposalText(answer),
          });
      }
    } catch (error) {
      setNote(task.signal.aborted ? "已请求停止" : error.message);
    } finally {
      controller.current = undefined;
      await reconnect();
      if (document.activeElement === document.body) area.current?.focus();
    }
  }
  async function clear() {
    if (single) return change({ type: "new" });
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
      work.setRewrite(null);
      clearOldDraft();
      if (document.activeElement === document.body) area.current?.focus();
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
      {...design?.ui}
      typography={reading.value}
      labels={{ ...zhCN, assistant: echo ? "本地回显" : engine }}
    >
      <header className="bar">
        <span className="brand">
          <i aria-hidden="true">✳</i> Agent Studio
        </span>
        <span className="engine">{echo ? "本地回显" : engine || "连接中"}</span>
        <button
          type="button"
          className="type-trigger"
          aria-label="阅读排版"
          title="阅读排版"
          popoverTarget="type-settings"
        >
          Aa
        </button>
        <section
          id="type-settings"
          className="type-popup"
          popover="auto"
          aria-label="阅读排版"
        >
          <div className="type-head">
            <strong>阅读排版</strong>
            <button
              type="button"
              aria-label="关闭排版"
              popoverTarget="type-settings"
              popoverTargetAction="hide"
            >
              ×
            </button>
          </div>
          <TypographyEditor key={layout} preference={reading} />
        </section>
        <button
          className="reset"
          onClick={clear}
          disabled={busy || resetting || !state?.entries.size}
        >
          ＋ 新会话
        </button>
        {single && (
          <SingleAgentBar
            view={single}
            busy={busy || resetting}
            onChange={change}
          />
        )}
      </header>
      <Workspace
        work={work}
        isComposing={draft.isComposing}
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
                <Conversation
                  process={design?.process}
                  state={state}
                  pageSize={60}
                />
              </div>
            )
          )}
          <Suggestion work={work} busy={busy || resetting} echo={echo} />
        </main>
        <footer>
          <div role="status" aria-label="执行状态">
            {resetting ? "正在新建会话…" : note || (busy ? "正在执行…" : "")}
          </div>
          <form onSubmit={submit}>
            <Attachment
              work={work}
              overLimit={input.length > 4000}
              busy={busy || resetting}
            />
            <textarea
              ref={area}
              readOnly={Boolean(single) && resetting}
              autoFocus={work.visible}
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
                  disabled={!controller.current && !single?.activeRequest}
                  onClick={() =>
                    stopRun(single, controller.current).catch(() =>
                      setNote("停止请求未确认，请重试"),
                    )
                  }
                >
                  停止
                </button>
              ) : (
                <button type="submit" disabled={!state || resetting || blocked}>
                  发送 ↑
                </button>
              )}
            </div>
          </form>
          <small>
            {single
              ? "本机保存 · 断线后继续执行"
              : "单人本地示例 · 服务退出后清除会话"}
          </small>
        </footer>
      </Workspace>
    </AgentUI>
  );
}
createRoot(document.getElementById("root")).render(<App />);
