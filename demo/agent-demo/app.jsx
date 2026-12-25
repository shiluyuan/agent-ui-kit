import { createRoot } from "react-dom/client";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { AgentUI, Message, zhCN } from "@shiluyuan/agent-ui-kit/react";
import {
  ChevronRight,
  ChevronDown,
  Sun,
  Moon,
  PanelRight,
  PanelLeftOpen,
  SquarePen,
  Copy,
  CircleCheck,
  Check,
  ChartColumn,
  ChartSpline,
  FileSpreadsheet,
  LoaderCircle,
  Square,
  ArrowUp,
  Sparkles,
  RotateCcw,
  Play,
  Paperclip,
  Zap,
  TrendingUp,
  Target,
  ArrowUpRight,
  ChartNoAxesCombined,
  WandSparkles,
} from "lucide-react";
import { session, useSession, active, agentNo, replay } from "./session.js";
import { personas, model, followUp, loadPreferences, styleFor } from "./config.js";
import { Mascot } from "./Mascot.jsx";
import { Sidebar, Dialog, time } from "./Product.jsx";
import { Report, Icon, FileCard } from "./Report.jsx";
import "./styles.css";

function steps(t) {
  return t.events
    .filter((e) => e.type === "tool.started")
    .map((e, i) => {
      const end = t.events.find(
        (z) => z.type === "tool.completed" && z.data.callId === e.data.callId,
      );
      const name = e.data.name;
      const ms = end ? Date.parse(end.createdAt) - Date.parse(e.createdAt) : null;
      return {
        name,
        end,
        ms,
        ok: end?.data.status === "succeeded",
        text: t.events.filter((x) => x.type === "reasoning.completed")[i]?.data.text,
      };
    });
}
const isReport = (t) =>
  t.status === "succeeded" && steps(t).some((z) => z.name === "summarize_metrics" && z.ok);
const phase = (t) =>
  !t
    ? "idle"
    : active(t)
      ? t.answer
        ? "writing"
        : t.events.length
          ? "working"
          : "thinking"
      : t.status === "failed"
        ? "error"
        : t.status === "succeeded"
          ? "happy"
          : "idle";
function Process({ t, design }) {
  const [manual, toggle] = useState(null);
  const live = active(t),
    tools = steps(t);
  const open =
    manual ?? (live ? design.behavior.expandWhileRunning : !design.behavior.collapseOnComplete);
  if (!live && !tools.length) return null;
  const count = tools.filter((e) => e.ok).length;
  const status = live
    ? t.answer
      ? "正在撰写回答"
      : count > 1
        ? "正在分析渠道表现"
        : count
          ? "正在汇总数据"
          : "正在思考"
    : t.status === "succeeded"
      ? "分析完成"
      : "执行已停止";
  return (
    <div className={"process " + (live ? "pending" : "")}>
      <button
        className="processhead"
        disabled={!tools.length}
        onClick={() => toggle(!open)}
        aria-expanded={open}
        data-id="process"
      >
        {live ? (
          <LoaderCircle className="spin" size={15} />
        ) : t.status === "succeeded" ? (
          <CircleCheck size={15} />
        ) : (
          <Square size={14} />
        )}
        <span>{status}</span>
        {tools.length > 0 && design.behavior.showToolCount && (
          <>
            <i className="dot" />
            {tools.length} 次工具调用
          </>
        )}
        {t.elapsed && design.behavior.showDuration ? (
          <>
            <i className="dot" />
            {(t.elapsed / 1000).toFixed(1)} 秒
          </>
        ) : null}
        {tools.length > 0 && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
      </button>
      {open && tools.length > 0 && (
        <div className="details">
          {tools.map((v, i) => (
            <div key={i} className="step">
              <span className="stepmark">
                {v.name === "read_metrics" ? (
                  <FileSpreadsheet size={14} />
                ) : (
                  <ChartColumn size={14} />
                )}
              </span>
              <span>
                {v.name === "read_metrics" ? "读取投放明细" : "汇总渠道指标"}
                <small>{v.text}</small>
              </span>
              {v.ok ? <small>{v.ms === 0 ? "＜1" : v.ms} ms</small> : v.end ? "失败" : "执行中"}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
// While streaming, close an unfinished bold lead for the Markdown renderer.
function displayText(value, live) {
  if (!live) return value;
  return value.replace(/^\*\*([^*]*)\*?$/, "**$1**");
}
function Turn({ t, person, index, setTab, tab, design, showFile }) {
  const [copied, set] = useState(false);
  const live = active(t);
  const success = t.status === "succeeded";
  const last = t.events.filter((e) => e.type === "reasoning.completed").at(-1);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t.answer);
      set(true);
      setTimeout(() => set(false), 1500);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(document.getElementById(t.runId));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(range);
    }
  };
  return (
    <div className="turn" data-status={t.status}>
      <div className="user">
        <div className="bubble">{t.question}</div>
      </div>
      <div className="assistant">
        <Mascot size={37} index={index} state={phase(t)} />
        <div className="response">
          <div className="by">
            <b>{person.name}</b>
            <time>{time(t.createdAt)}</time>
          </div>
          <Process t={t} design={design} />
          {t.answer && (
            <div id={t.runId} className={"answer " + (live ? "writing" : "")}>
              <Message
                entry={{ role: "assistant", kind: "message", text: displayText(t.answer, live) }}
              />
            </div>
          )}
          {!success && !live && (
            <p className="problem">
              {t.status === "failed"
                ? last?.data.text || "生成失败，请稍后重试。"
                : "已停止生成。"}
            </p>
          )}
          {showFile && isReport(t) && (
            <FileCard onClick={() => setTab("brief")} chosen={tab === "brief"} />
          )}
          {!live && (
            <div className="actions">
              {t.answer && (
                <Icon onClick={copy} label={copied ? "已复制" : "复制回答"}>
                  {copied ? <Check /> : <Copy />}
                </Icon>
              )}
              <Icon
                onClick={() =>
                  replay
                    ? session.play(replay.turns.findIndex((x) => x.runId === t.runId))
                    : session.edit(t.question)
                }
                label={replay ? "回放本轮" : "重新编辑问题"}
              >
                {replay ? <RotateCcw /> : <SquarePen />}
              </Icon>
              {copied && <small>已复制</small>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
function Welcome({ person, index, select, setTab }) {
  return (
    <div className="welcome">
      <div className="hello">
        <Mascot index={index} size={74} />
        <h1>你好，我是{person.name}</h1>
        <p>
          {!index
            ? "上周的投放明细已经就绪。想先看哪个指标？"
            : "我可以协助你完成" + person.tag + "。"}
        </p>
      </div>
      {!index && <FileCard source onClick={() => setTab("data")} />}
      <div className="hints">
        {(index
          ? [[Sparkles, person.prompt, person.prompt]]
          : [
              [ChartNoAxesCombined, "生成渠道投放周报", person.prompt],
              [Target, "比较各渠道的投入产出", "比较四个渠道的 ROI 和订单数，分析各自的优势。"],
              [TrendingUp, "规划下一周的预算", "下周的投放总额不变，怎么在四个渠道间分配？"],
            ]
        ).map(([I, l, p]) => (
          <button key={l} onClick={() => select(p)}>
            <I size={17} />
            {l}
            <ArrowUpRight size={15} />
          </button>
        ))}
      </div>
    </div>
  );
}
function Composer({ view, index, person, modelName, show, select, field }) {
  const [menu, display] = useState(false);
  const task = view.items.at(-1),
    busy = active(task),
    allow = view.configured && view.online && view.ready;
  const submit = () => {
    if (!busy && allow && view.draft.trim()) void session.send(view.draft);
  };
  const next = replay?.turns[view.items.length];
  const ready = task && isReport(task) && task.status === "succeeded" && !busy;
  useLayoutEffect(() => {
    if (field.current) {
      field.current.style.height = "auto";
      field.current.style.height = Math.min(field.current.scrollHeight, 126) + "px";
    }
  }, [view.draft]);
  return (
    <div className="dock">
      <div className="wrap">
        {(!view.online || !view.configured || view.error) && (
          <p className="problem">
            {!view.online
              ? "工作区连接中断，正在重新连接。"
              : !view.configured
                ? "请在服务端配置模型。"
                : view.error}
          </p>
        )}
        {ready && !index && !view.draft && !replay && view.items.length === 1 && (
          <div className="suggestions">
            <button onClick={() => select(followUp)}>
              <Sparkles />
              {"追加 2 万元预算怎么分？"}
            </button>
            <button onClick={() => select("对比小红书与抖音的成交额和投放花费。")}>
              <ChartSpline />
              对比渠道成交额
            </button>
          </div>
        )}
        <div className={"composer " + (replay ? "isReplay" : "")}>
          {replay ? (
            <button
              className="replaytext"
              disabled={busy}
              onClick={() => session.play(next ? view.items.length : 0)}
            >
              {busy ? "正在回放真实对话…" : next ? next.question : "从第一轮开始回放"}
            </button>
          ) : (
            <textarea
              aria-label="输入消息"
              ref={field}
              rows={1}
              placeholder={"给" + person.name + "发消息…"}
              value={view.draft}
              disabled={!allow}
              onChange={(e) => session.edit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          )}
          <div className="tools row">
            {!replay && (
              <>
                <Icon label="工作区文件" onClick={() => show("files")}>
                  <Paperclip />
                </Icon>
                <Icon label="快捷指令" onClick={() => display(!menu)}>
                  <WandSparkles />
                </Icon>
                <span className="rule" />
              </>
            )}
            <button className="modelbutton" onClick={() => show("model")}>
              <span className="modelmark">
                <Zap size={14} fill="currentColor" />
              </span>
              {modelName}
              <ChevronDown size={13} />
            </button>
            <div className="grow" />
            {replay && (
              <button onClick={() => show("offline")} className="replaylabel">
                交互回放
              </button>
            )}
            <Icon
              label={busy ? "停止生成" : replay ? "播放" : "发送"}
              className={"send " + (busy ? "stop" : "")}
              disabled={
                busy ? task?.status === "sending" : !replay && (!view.draft.trim() || !allow)
              }
              onClick={
                busy
                  ? session.cancel
                  : replay
                    ? () => session.play(next ? view.items.length : 0)
                    : submit
              }
            >
              {busy ? (
                <Square size={13} fill="currentColor" />
              ) : replay ? (
                <Play fill="currentColor" />
              ) : (
                <ArrowUp />
              )}
            </Icon>
          </div>
          {menu && (
            <>
              <div className="dimmer" onClick={() => display(false)} />
              <div className="popup">
                {[person.prompt, "用三句话总结上面的内容。", "把上面的内容整理成待办清单。"].map(
                  (x) => (
                    <button
                      key={x}
                      onClick={() => {
                        select(x);
                        display(false);
                      }}
                    >
                      {x}
                    </button>
                  ),
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
function App() {
  const view = useSession(),
    index = agentNo(view.sessionId),
    person = personas[index];
  const [options, update] = useState(loadPreferences),
    [panel, setPanel] = useState(replay && innerWidth > 1060 ? "brief" : null),
    [slim, hide] = useState(innerWidth < 850),
    [dialog, show] = useState(null);
  const design = styleFor(options),
    d = design.colors,
    night = options.theme === "night",
    last = view.items.at(-1),
    state = phase(last);
  const scroller = useRef(null),
    field = useRef(null),
    sticky = useRef(true);
  const reports = view.items.filter(isReport);
  const modelName = view.model === "qwen3-4b" ? "Qwen3 4B" : model;
  const select = (i, id, fresh = false) => {
    if (replay) {
      show("offline");
      return;
    }
    setPanel(null);
    if (innerWidth < 850) hide(true);
    sticky.current = true;
    void session.go(i, id, fresh);
  };
  const edit = (t) => {
    if (replay) {
      if (t === replay.turns[0].question) session.play(0);
      else show("offline");
      return;
    }
    session.edit(t);
    requestAnimationFrame(() => field.current?.focus());
  };
  function setTab(tab) {
    setPanel(tab);
    if (tab && innerWidth < 850) hide(true);
  }
  useLayoutEffect(() => {
    const sc = scroller.current;
    const scroll = () => {
      if (sticky.current) sc.scrollTop = sc.scrollHeight;
    };
    const observer = new ResizeObserver(scroll);
    observer.observe(sc.firstChild);
    observer.observe(sc);
    scroll();
    return () => observer.disconnect();
  }, [view.sessionId]);
  useLayoutEffect(() => {
    sticky.current = true;
    scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [last?.runId, view.sessionId]);
  useEffect(() => {
    const m = matchMedia("(max-width:850px)");
    const change = () => {
      hide(m.matches);
      if (m.matches) setPanel(null);
    };
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("agent-demo.style.v1", JSON.stringify(options));
    } catch {}
  }, [options]);
  useEffect(() => {
    const fn = (e) => {
      if (e.key === "Escape" && !dialog) {
        if (panel) setPanel(null);
        else if (innerWidth < 850) hide(true);
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [panel, dialog]);
  return (
    <AgentUI
      className={"app " + (night ? "night " : "") + (panel ? "split" : "")}
      density="compact"
      theme={night ? "dark" : "light"}
      labels={zhCN}
      typography={{ preset: "data", fontSizeBody: options.size, lineHeight: options.spacing }}
      style={{
        "--ink": d.textColor,
        "--bg": d.backgroundColor,
        "--base": d.surfaceColor,
        "--muted": d.mutedColor,
        "--line": d.borderColor,
        "--accent": d.accentColor,
        "--body": design.metrics.fontSizeBody + "px",
        "--leading": design.metrics.lineHeight,
        "--gap": design.metrics.paragraphGap + "px",
        "--process": design.metrics.processSize + "px",
      }}
    >
      {!slim && (
        <button className="mobileback" aria-label="关闭侧栏" onClick={() => hide(true)} />
      )}
      <Sidebar {...{ view, index, state, show, select, slim, hide }} />
      <main>
        <header className="top">
          {slim && (
            <Icon label="展开侧栏" onClick={() => hide(false)}>
              <PanelLeftOpen />
            </Icon>
          )}
          <Mascot index={index} size={35} state={state === "happy" ? "idle" : state} />
          <div className="topname">
            <b>{person.name}</b>
            <span
              className={
                "status " +
                (!view.online || !view.configured ? "offline" : active(last) ? "busy" : "")
              }
            />
            <span className="role">
              {active(last) ? (last.answer ? "正在回答" : "工作中") : person.role}
            </span>
          </div>
          <div className="grow" />
          <Icon
            label={night ? "切换到浅色" : "切换到深色"}
            onClick={() => update({ ...options, theme: night ? "day" : "night" })}
          >
            {night ? <Sun /> : <Moon />}
          </Icon>
          {!replay ? (
            <Icon label="新建对话" onClick={() => select(index, null, true)}>
              <SquarePen />
            </Icon>
          ) : (
            <Icon label="重新回放" onClick={() => session.play(0)}>
              <RotateCcw />
            </Icon>
          )}
          <span className="rule" />
          <Icon
            label={panel ? "收起工作台" : "打开工作台"}
            className={panel ? "point" : ""}
            onClick={() => setTab(panel ? null : reports.length ? "brief" : "data")}
          >
            <PanelRight />
          </Icon>
        </header>
        <div
          className="scroll"
          ref={scroller}
          onScroll={(e) => {
            const n = e.currentTarget;
            sticky.current = n.scrollTop + n.clientHeight >= n.scrollHeight - 60;
          }}
        >
          <div className="wrap history">
            {view.items.length === 0 ? (
              <Welcome {...{ index, person, setTab }} select={edit} />
            ) : (
              <>
                <div className="date">
                  {new Date(view.items[0].createdAt)
                    .toLocaleDateString("zh-CN", {
                      month: "long",
                      day: "numeric",
                      weekday: "short",
                    })
                    .replace("日", "日 · ")}
                </div>
                {view.items.map((t) => (
                  <Turn
                    {...{ t, person, index, setTab, design }}
                    key={t.runId}
                    showFile={reports[0]?.runId === t.runId}
                    tab={panel}
                  />
                ))}
              </>
            )}
          </div>
        </div>
        <Composer {...{ view, index, person, modelName, field, show }} select={edit} />
      </main>
      {panel && (
        <Report tab={panel} setTab={setTab} available={!!reports.length} turns={reports} />
      )}
      {dialog && (
        <Dialog
          which={dialog}
          close={() => show(null)}
          {...{ view, index, select, options, setTab, modelName }}
          change={update}
          report={!!reports.length}
        />
      )}
    </AgentUI>
  );
}
createRoot(document.getElementById("root")).render(<App />);
