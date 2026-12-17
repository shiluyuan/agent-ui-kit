import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AgentPanel,
  AgentUI,
  Conversation,
  useComposerDraft,
  useConversation,
  zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import { httpEventSource, isClosed } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./style.css";

const labels = {
  side: "移至侧栏",
  main: "切换到主对话",
  collapse: "收起对话",
  expand: "展开对话",
  resize: "侧栏宽度",
};

function eventSource(sessionId) {
  if (!sessionId)
    return {
      readPage: async () => ({ events: [], nextCursor: "0" }),
      subscribe: () => () => {},
    };
  const path = (cursor) =>
    "sessionId=" + encodeURIComponent(sessionId) + "&after=" + (cursor ?? "0");
  const source = httpEventSource({
    page: (after) => "/history?" + path(after),
    stream: (after) => "/events?format=page&" + path(after),
    snapshot: () => "/history?" + path(0),
  });
  // A history page is not a full snapshot. Rebuild across pages if the
  // stream jumps; the Kit then requests the tail and reconnects after it.
  source.readSnapshot = async (signal) => {
    const events = [];
    let cursor = "0";
    for (;;) {
      const page = await source.readPage(cursor, signal);
      events.push(...page.events);
      if (!page.hasMore) return { events, cursor: page.nextCursor };
      if (Number(page.nextCursor) <= Number(cursor))
        throw Error("历史游标未推进");
      cursor = page.nextCursor;
    }
  };
  return source;
}

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw Error(response.status === 409 ? "请求状态已变更" : "请求未被接受");
  return response.json();
}

function Workspace() {
  const [sessions, list] = useState([]);
  const [current, select] = useState(null);
  const [backend, engine] = useState("");
  const [offline, disconnect] = useState(false);
  const [revision, refresh] = useState(0);
  const [mode, layout] = useState(
    location.search === "?mode=side" ? "side" : "main",
  );
  const [width, resize] = useState(430);
  const [collapsed, collapse] = useState(false);
  const [preset, detail] = useState("standard");
  const [pending, posting] = useState([]);
  // Drafts never go to the service or localStorage. Only messages are durable.
  const drafts = useRef(new Map());
  const source = useMemo(() => eventSource(current), [current]);
  const { state, connection } = useConversation({
    sessionId: current ?? "initial",
    source,
  });
  const active = useMemo(
    () => [...state.runs.values()].find((run) => !isClosed(run.status)),
    [state.runs],
  );
  const transcript = useRef(null),
    follow = useRef(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    async function sync() {
      try {
        const response = await fetch("/sessions", { signal });
        if (!response.ok) throw Error("会话列表暂不可用");
        const data = await response.json();
        if (signal.aborted) return;
        engine(data.backend);
        disconnect(false);
        list((rows) => {
          const saved = new Set(data.sessions.map((s) => s.sessionId));
          const local = rows.filter(
            (row) => row.local && !saved.has(row.sessionId),
          );
          return [...local, ...data.sessions];
        });
        // Restore only an ID that is still visible to this authenticated owner.
        const saved = data.sessions.find(
          (s) => s.sessionId === window.history.state?.sessionId,
        );
        select(
          (id) => id ?? saved?.sessionId ?? data.sessions[0]?.sessionId ?? null,
        );
      } catch {
        if (!signal.aborted) disconnect(true);
      }
      if (!signal.aborted) timer = setTimeout(sync, 5000);
    }
    sync();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [revision]);

  function choose(id) {
    collapse(false);
    follow.current = true;
    select(id);
  }
  function start() {
    const sessionId = crypto.randomUUID();
    list((rows) => {
      const count = rows.filter((row) => row.local).length;
      const title = count ? "新对话 " + (count + 1) : "新对话";
      return [{ sessionId, local: true, title }, ...rows];
    });
    choose(sessionId);
  }
  useEffect(() => {
    if (backend && !sessions.length && !current) start();
  }, [backend, sessions.length, current]);
  useEffect(() => {
    if (current) window.history.replaceState({ sessionId: current }, "");
  }, [current]);
  useEffect(() => {
    if (follow.current && transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [state, collapsed, mode]);
  useEffect(() => {
    if (state.sequence) refresh((n) => n + 1);
  }, [current, active?.id]);

  const title = sessions.find((s) => s.sessionId === current)?.title;
  const resolve = (request) => post("/resolve", request);
  return (
    <AgentUI
      className="studio"
      labels={{
        ...zhCN,
        assistant: backend === "echo" ? "本地回显" : backend || zhCN.assistant,
      }}
      theme="light"
      density="compact"
      preset={preset}
    >
      <aside className="rail">
        <div className="brand">
          <svg aria-hidden="true" viewBox="0 0 32 32">
            <path d="M5 12 16 5l11 7-11 7zM5 17l11 7 11-7M5 22l11 7 11-7" />
          </svg>
          Agent Studio
        </div>
        <button
          type="button"
          className="create"
          onClick={start}
          disabled={!backend}
        >
          <span aria-hidden="true">＋</span> 新建会话
        </button>
        <small>对话记录</small>
        <nav aria-label="会话列表">
          {sessions.map(({ sessionId, title, active }) => (
            <button
              key={sessionId}
              type="button"
              aria-current={sessionId === current}
              title={title}
              onClick={() => choose(sessionId)}
            >
              <i className={active ? "active" : ""} aria-hidden="true" />
              <span>{title || "新对话"}</span>
            </button>
          ))}
        </nav>
        <small className="backend" role="status">
          {offline
            ? "正在重新连接…"
            : backend === "echo"
              ? "本地回显"
              : backend || "连接中…"}
        </small>
      </aside>
      <main className="desk" data-mode={mode} data-collapsed={collapsed}>
        <section
          className="notes"
          hidden={mode === "main"}
          aria-label="工作笔记"
        >
          <strong>工作笔记</strong>
          <small>笔记只保留在当前页面，不会自动发送给助手。</small>
          <textarea
            aria-label="笔记正文"
            placeholder="在这里整理思路，或粘贴助手的回复…"
          />
        </section>
        <AgentPanel
          mode={mode}
          title={title || "新对话"}
          labels={labels}
          onModeChange={(next) => {
            layout(next);
            window.history.replaceState(
              { sessionId: current },
              "",
              next === "main" ? "/" : "/?mode=side",
            );
          }}
          sideWidth={width}
          onSideWidthChange={resize}
          collapsed={collapsed}
          onCollapsedChange={mode === "side" ? collapse : undefined}
        >
          <div
            className="messages"
            ref={transcript}
            onScroll={({ currentTarget: box }) => {
              follow.current =
                box.scrollHeight - box.scrollTop - box.clientHeight < 56;
            }}
          >
            {!current && (
              <p role="status">
                {offline ? "无法连接本地服务，正在重试…" : "读取会话…"}
              </p>
            )}
            {current && (
              <Conversation
                state={state}
                connection={connection}
                pageSize={60}
                capabilities={{ resolveApproval: true, answer: true }}
                actions={{ resolveApproval: resolve, answer: resolve }}
                emptyContent={
                  connection === "connected" && (
                    <div className="welcome">
                      <h1>开始一段新对话</h1>
                      <p>
                        {backend === "echo"
                          ? "本地回显会原样返回输入，不调用外部模型。"
                          : "输入消息，或在侧栏中边记录边对话。"}
                      </p>
                    </div>
                  )
                }
              />
            )}
          </div>
          {/* Keep only in-flight composers mounted across session switches.
              A late receipt can clear its own unchanged draft, never a sibling. */}
          {[...new Set([...pending, current])].filter(Boolean).map((id) => (
            <Input
              key={id}
              id={id}
              hidden={id !== current}
              drafts={drafts.current}
              state={state}
              connection={connection}
              active={active}
              preset={preset}
              detail={detail}
              onPosting={(busy) => {
                posting((all) =>
                  busy ? [...all, id] : all.filter((item) => item !== id),
                );
                if (!busy) refresh((n) => n + 1);
              }}
            />
          ))}
        </AgentPanel>
      </main>
    </AgentUI>
  );
}

function Input({
  id,
  hidden,
  drafts,
  state,
  active,
  connection,
  preset,
  detail,
  onPosting,
}) {
  const [entry] = useState(() => {
    if (!drafts.has(id)) drafts.set(id, {});
    return drafts.get(id);
  });
  const draft = useComposerDraft(entry.text, (value) => {
    entry.text = value;
  });
  const [note, report] = useState(entry.error);
  const [busy, working] = useState(false);
  const [accepted, wait] = useState(entry.runId);
  const pending = accepted && !state.runs.has(accepted);
  const locked = busy || pending || connection !== "connected";

  async function send(event) {
    event.preventDefault();
    const input = draft.value.trim();
    if (hidden || !input || locked || active || draft.isComposing()) return;
    const clear = draft.captureClear();
    // A lost HTTP receipt is ambiguous. A manual retry of this input uses
    // the original ID, even after switching to another conversation.
    if (entry.retry?.input !== input)
      entry.retry = {
        sessionId: id,
        input,
        clientRequestId: crypto.randomUUID(),
      };
    onPosting(true);
    working(true);
    entry.error = "";
    report("");
    try {
      const { runId } = await post("/run", entry.retry);
      entry.runId = runId;
      wait(runId);
      entry.retry = undefined;
      clear();
    } catch {
      entry.error = "未确认送达，请核对记录。同一内容可安全重试。";
      report(entry.error);
    } finally {
      working(false);
      onPosting(false);
    }
  }
  async function stop() {
    working(true);
    report("");
    try {
      await post("/cancel", { sessionId: id, runId: active.id });
    } catch {
      report("未确认停止，请核对当前状态。");
    } finally {
      working(false);
    }
  }
  return (
    <form hidden={hidden} onSubmit={send} className="composer">
      {note && <div role="alert">{note}</div>}
      <textarea
        {...draft.textareaProps}
        rows={2}
        maxLength={4000}
        aria-label="消息"
        placeholder={
          active ? "可以先写下一条消息…" : "输入消息，按 Enter 发送…"
        }
      />
      <div className="controls">
        <select
          aria-label="过程展示"
          value={preset}
          onChange={(e) => detail(e.target.value)}
        >
          <option value="compact">极简</option>
          <option value="standard">标准</option>
          <option value="detailed">详细</option>
          <option value="professional">专业</option>
        </select>
        <small role="status">
          {busy ? (
            "提交中…"
          ) : active || pending ? (
            "执行中…"
          ) : (
            <span className="keyboard-tip">Shift + Enter 换行</span>
          )}
        </small>
        {active ? (
          <button type="button" onClick={stop} disabled={busy}>
            停止
          </button>
        ) : (
          <button
            type="submit"
            className="auk-primary"
            disabled={locked || !draft.value.trim()}
          >
            发送 ↑
          </button>
        )}
      </div>
    </form>
  );
}

createRoot(document.getElementById("root")).render(<Workspace />);
