import { useState, useEffect, useRef } from "react";
import {
  Moon,
  Sun,
  FileDown,
  X,
  Files,
  Settings2,
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  Search,
  History,
  Check,
  RotateCcw,
} from "lucide-react";
import { personas, saveFile, styleFor, defaults } from "./config.js";
import { Mascot } from "./Mascot.jsx";
import { session, agentNo, active, replay } from "./session.js";
import { Icon, FileCard } from "./Report.jsx";
export const time = (ts) =>
  new Date(ts).toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
export function Mark() {
  return (
    <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="agentdemosky" x1="0" x2=".5" y1="0" y2="1">
          <stop stopColor="#67c4ff" />
          <stop offset=".7" stopColor="#3263ff" />
        </linearGradient>
      </defs>
      <path
        d="M2 25.2 14.8 4.4c1.1-1.8 3.4-1.8 4.5 0l10.8 20.8c.6 1.2-.2 2.3-1.4 2.3h-6.2l-6.3-12.7-7.2 12.7H3.2c-1.4 0-1.9-1.2-1.2-2.3"
        fill="url(#agentdemosky)"
      />
      <path d="m10.7 27.6 5.8-9.4 4.5 9.4Z" fill="#85aeff" />
      <path
        d="M14.8 4.4c1-1.9 3.6-1.8 4.5 0l10.8 20.8c.6 1.1-.2 2.3-1.4 2.3h-6.2l-9-20.9Z"
        fill="#274ae0"
      />
    </svg>
  );
}
export function Sidebar({ view, index, state, show, select, slim, hide }) {
  const [q, search] = useState(""),
    [expanded, flip] = useState(true),
    ref = useRef(null);
  useEffect(() => {
    function key(e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        hide(false);
        setTimeout(() => ref.current?.focus());
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <nav className={"rail " + (slim ? "slim" : "")}>
      <div className="brand row">
        <Mark />
        <strong>Agent Demo</strong>
        <span className="grow" />
        <Icon label="收起侧栏" onClick={() => hide(true)}>
          <PanelLeftClose />
        </Icon>
      </div>
      <div className="search">
        <Search size={16} />
        <input
          placeholder="搜索助手和对话"
          aria-label="搜索助手和对话"
          value={q}
          onChange={(e) => search(e.target.value)}
          ref={ref}
        />
        {q ? (
          <Icon label="清除搜索" onClick={() => search("")}>
            <X />
          </Icon>
        ) : (
          <kbd>⌘ K</kbd>
        )}
      </div>
      <div className="navlinks">
        <button onClick={() => show("sessions")}>
          <History />
          对话记录
        </button>
        <button onClick={() => show("files")}>
          <Files />
          我的文件
        </button>
      </div>
      <div className="people">
        <div className="group">
          <button onClick={() => flip(!expanded)}>
            {expanded ? <ChevronDown /> : <ChevronRight />}我的助手
          </button>
          <span>{personas.length}</span>
        </div>
        {(expanded || q) &&
          personas.map(({ name, role, tag }, i) => {
            const slots = view.sessions.filter((s) => s.sessionId.startsWith("agent-demo-" + i + "-"));
            const match = slots.find((s) => s.title.includes(q));
            if (!match && !(name + role + tag).toLowerCase().includes(q.trim().toLowerCase()))
              return null;
            const r = slots[0],
              running = r?.active || (index === i && active(view.items.at(-1)));
            return (
              <button
                key={i}
                className={"person " + (index === i ? "chosen" : "")}
                onClick={() => {
                  select(i, q ? match?.sessionId : null);
                  search("");
                }}
                data-id={"contact-" + i}
              >
                <Mascot
                  index={i}
                  size={42}
                  state={
                    index === i
                      ? state === "happy"
                        ? "idle"
                        : state
                      : running
                        ? "working"
                        : "idle"
                  }
                />
                <span className="person-body">
                  <span className="spread row">
                    <b>{name}</b>
                    {r && <time>{time(r.lastActivityAt)}</time>}
                  </span>
                  <small className={running ? "busy" : ""}>
                    {running ? "正在处理…" : r?.title || role}
                  </small>
                </span>
              </button>
            );
          })}
        {q &&
          !personas.some(({ name, role, tag }) =>
            (name + role + tag).toLowerCase().includes(q.trim().toLowerCase()),
          ) &&
          !view.sessions.some((s) => s.title.includes(q)) && (
            <small className="noresult">没有匹配的对话</small>
          )}
      </div>
      <div className="account">
        <span className="monogram">LY</span>
        <div className="grow">
          <b>个人空间</b>
          <small>{replay ? "本地回放" : "本地工作区"}</small>
        </div>
        <Icon label="外观设置" onClick={() => show("settings")}>
          <Settings2 />
        </Icon>
      </div>
    </nav>
  );
}
export function Dialog({
  which,
  close,
  view,
  index,
  select,
  options,
  change,
  report,
  setTab,
  modelName,
}) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  const update = (patch) => change({ ...options, ...patch });
  const title = {
    sessions: "对话记录",
    files: "我的文件",
    settings: "外观设置",
    model: "当前模型",
    contact: personas[index].name,
    offline: "交互回放",
  }[which];
  const settings = which === "settings";
  function choice(k, values) {
    return (
      <div className="select">
        {values.map(([v, label]) => (
          <button
            className={options[k] === v ? "picked" : ""}
            onClick={() => update({ [k]: v })}
            key={String(v)}
          >
            {label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal">
        <div className="spread row">
          <h2>{title}</h2>
          <Icon label="关闭" onClick={close}>
            <X />
          </Icon>
        </div>
        {settings && (
          <>
            <div className="setting">
              界面主题
              {choice("theme", [
                [
                  "day",
                  <>
                    <Sun />
                    浅色
                  </>,
                ],
                [
                  "night",
                  <>
                    <Moon />
                    深色
                  </>,
                ],
              ])}
            </div>
            <div className="setting">
              正文字号
              {choice(
                "size",
                [13, 14, 15, 16].map((v) => [v, v + " px"]),
              )}
            </div>
            <div className="setting">
              行间距
              {choice("spacing", [
                [1.55, "紧凑"],
                [1.7, "标准"],
                [1.9, "宽松"],
              ])}
            </div>
            <div className="setting">
              任务完成后
              {choice("fold", [
                [true, "收起过程"],
                [false, "保留展开"],
              ])}
            </div>
            <div className="row spread settingsfoot">
              <button onClick={() => change(defaults)}>
                <RotateCcw />
                恢复默认
              </button>
              <button
                className="blue"
                onClick={() =>
                  saveFile(
                    "Agent-Demo-Design.json",
                    JSON.stringify(styleFor(options), null, 2),
                    "application/json",
                  )
                }
              >
                <FileDown />
                导出配置
              </button>
            </div>
          </>
        )}
        {which === "sessions" && (
          <div className="list">
            {!view.sessions.length && <p>发送第一条消息后，对话会保存在这里。</p>}
            {view.sessions.map((s) => (
              <button
                key={s.sessionId}
                onClick={() => {
                  if (!replay) select(agentNo(s.sessionId), s.sessionId);
                  else session.go();
                  close();
                }}
              >
                <Mascot index={agentNo(s.sessionId)} size={32} />
                <span className="clip grow">{s.title}</span>
                <time>{time(s.lastActivityAt)}</time>
              </button>
            ))}
          </div>
        )}
        {which === "files" && (
          <div className="files">
            {report && (
              <FileCard
                onClick={() => {
                  close();
                  setTab("brief");
                }}
              />
            )}
            <FileCard
              source
              onClick={() => {
                close();
                setTab("data");
              }}
            />
          </div>
        )}
        {which === "model" && (
          <>
            <h3 className="modeltitle">
              <span className="modelmark">✦</span>
              {modelName}
              <Check size={17} />
            </h3>
            <p>
              {replay
                ? "这轮对话和工具记录来自实际运行。回放在本页完成，不发送网络请求。"
                : modelName.includes("Qwen")
                  ? "本地模型在这台服务器上运行。渠道分析使用只读工具读取示例数据。"
                  : "模型请求由服务端通过 OpenCode Go 发出。渠道分析使用只读工具读取示例数据。"}
            </p>
          </>
        )}
        {which === "offline" && (
          <>
            <p>
              这是小蓝的两轮真实对话回放。你可以重看生成过程、检查源数据、下载周报，或切换主题。启动本地服务后，可以切换助手和自由提问。
            </p>
            <button
              className="blue restart"
              onClick={() => {
                close();
                session.play(0);
              }}
            >
              <RotateCcw />
              从第一轮播放
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
