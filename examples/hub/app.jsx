import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ActivityStream,
  AgentPresence,
  AgentShell,
  AgentUI,
  Conversation,
  RunOptions,
  RunTree,
  SurfaceRenderer,
  zhCN,
} from "../../dist/react/index.js";
import {
  officialAgentUIProfiles,
  appearancePresets,
  httpEventSource,
  projectRuntimeEvent,
  replayEvents,
  watchConversation,
  workActivitiesForRun,
} from "../../dist/core/index.js";
import { basicSurfaceCatalog } from "../../dist/surfaces/index.js";
import conversationFixture from "../../docs/examples/conversation.jsonl";
import optionalFixture from "../../docs/examples/optional-families.jsonl";
import workspaceFixture from "../../docs/examples/workspace.jsonl";
import backgroundFixture from "../../docs/examples/background.jsonl";
import "../../dist/styles.css";
import "./styles.css";
import { eventCatalog } from "./event-catalog.js";
import { ProductDemos } from "./product-demos.jsx";

const profileNames = Object.keys(officialAgentUIProfiles);
const fixtures = {
  conversation: { label: "会话与审批", id: "s-1", text: conversationFixture },
  optional: { label: "计划与交互", id: "s-opt", text: optionalFixture },
  workspace: { label: "Coding / Review", id: "workspace", text: workspaceFixture },
  background: { label: "后台任务 / Fleet", id: "s-work", text: backgroundFixture },
};
const runtimeExtensions = eventCatalog.runtime.filter((event) => event.runtimeOnly);
function parseFixture(text) {
  return text.trim().split("\n").map((line) => JSON.parse(line));
}
function stateFor(name, limit) {
  const fixture = fixtures[name];
  const rows = parseFixture(fixture.text);
  return replayEvents(fixture.id, rows.slice(0, limit ?? rows.length));
}
function fixtureNameForProfile(name) {
  if (name === "fleet" || name === "bot") return "background";
  if (name === "workspace" || name === "coding" || name === "review") return "workspace";
  if (name === "data-agent") return "optional";
  return "conversation";
}
function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toISOString().slice(11, 19);
}
function relativeTime(value, start) {
  const delta = new Date(value).getTime() - new Date(start).getTime();
  return Number.isFinite(delta) ? `T+${(delta / 1000).toFixed(1)}s` : "T+—";
}
function eventEnvelope(event) {
  return {
    ...event,
    runtimeSequence: String(event.sequence),
    executionId: "demo-execution",
    epoch: "demo-epoch",
    harnessId: "ui-kit-demo",
    transportId: "local-replay",
  };
}
function projectionLabel(event) {
  try {
    const projection = projectRuntimeEvent(eventEnvelope(event));
    if (projection.kind === "ui-events") return `UI Event · ${projection.events.map((item) => item.type).join(", ")}`;
    return projection.kind === "state" ? "Shared State" : projection.kind === "surface" ? "Surface" : "Resource";
  } catch {
    return "未进入 Runtime 信封";
  }
}
function statusFor(state) {
  const runs = [...state.runs.values()];
  return runs.at(-1)?.status ?? "idle";
}

function Metric({ value, label, tone = "blue" }) {
  return <div className={`hub-metric hub-${tone}`}><strong>{value}</strong><span>{label}</span></div>;
}
function Pill({ children, tone = "neutral" }) {
  return <span className={`hub-pill hub-pill-${tone}`}>{children}</span>;
}
function SectionTitle({ eyebrow, title, detail }) {
  return <div className="hub-section-title"><div><small>{eyebrow}</small><h2>{title}</h2></div>{detail && <p>{detail}</p>}</div>;
}

function TimelineRail({ events, selected, onSelect }) {
  const start = events[0]?.createdAt;
  return <div className="hub-timeline-rail">
    {events.map((event) => <button className={event.id === selected ? "is-active" : ""} key={event.id} onClick={() => onSelect(event)}>
      <span className="hub-time">{relativeTime(event.createdAt, start)}</span>
      <strong>{event.type}</strong>
      <small>seq {event.sequence} · {formatTime(event.createdAt)}</small>
    </button>)}
  </div>;
}

function EventInspector({ events }) {
  const [selectedId, setSelectedId] = useState(events[0]?.id);
  const selected = events.find((event) => event.id === selectedId) ?? events[0];
  if (!selected) return <div className="hub-empty">暂无事件</div>;
  return <div className="hub-event-inspector">
    <TimelineRail events={events} selected={selected.id} onSelect={(event) => setSelectedId(event.id)} />
    <article className="hub-event-detail">
      <div className="hub-detail-head"><Pill tone="blue">{selected.type}</Pill><span>{relativeTime(selected.createdAt, events[0].createdAt)}</span></div>
      <h3>{selected.data?.title ?? selected.data?.name ?? selected.type}</h3>
      <p className="hub-muted">{projectionLabel(selected)}</p>
      <pre>{JSON.stringify(selected.data, null, 2)}</pre>
    </article>
  </div>;
}

function ConversationFrame({ profile, state, children, processTime = true }) {
  const timing = useMemo(() => ({
    sessionId: state.sessionId,
    runId: [...state.runs.keys()][0] ?? "r-1",
    durationMs: Math.max(0, state.sequence * 500),
    spans: [...state.entries.values()].filter((entry) => entry.kind === "tool" || entry.kind === "reasoning").map((entry) => ({
      kind: entry.kind === "tool" ? "tool" : "reasoning",
      id: entry.id,
      durationMs: 650,
    })),
  }), [state]);
  return <AgentUI profile={profile} labels={zhCN} theme="light" display={processTime ? { processTime: "shown" } : undefined}>
    {children ?? <Conversation state={state} process={{ showDuration: processTime }} timingForRun={() => timing} />}
  </AgentUI>;
}

function Overview({ profileName, setProfileName, onNavigate }) {
  const profile = officialAgentUIProfiles[profileName];
  const state = stateFor(fixtureNameForProfile(profileName));
  const firstRun = [...state.runs.keys()][0];
  return <div className="hub-overview">
    <section className="hub-hero">
      <div><Pill tone="green">AGENT UI KIT · LIVE BUILD</Pill><h1>让 Agent 的每一秒都可读、可配置、可回放。</h1><p>一个统一的产品级 Demo Hub，所有画面都来自 Core State、Profile、Reducer 和真实组件构建产物。</p><div className="hub-hero-actions"><button className="hub-primary" onClick={() => onNavigate("timeline")}>查看时间线</button><button onClick={() => onNavigate("profiles")}>浏览 12 个产品形态</button></div></div>
      <div className="hub-hero-orbit"><span>RUNTIME</span><b>→</b><span>CORE STATE</span><b>→</b><span>UI SURFACE</span><em>agent-ui.events/1</em></div>
    </section>
    <div className="hub-metrics"><Metric value={eventCatalog.counts.ui} label="UI Event Types"/><Metric value={eventCatalog.counts.runtimeOnly} label="Runtime Extensions" tone="violet"/><Metric value={profileNames.length} label="Official Profiles" tone="amber"/><Metric value={eventCatalog.counts.agui} label="AG-UI Frames" tone="green"/></div>
    <section className="hub-panel hub-preview-panel">
      <SectionTitle eyebrow="PRODUCT PREVIEW" title="同一套 Core，切换成不同产品" detail="Profile 只改变布局、密度和过程策略，不复制一套 UI。" />
      <div className="hub-profile-switcher">{profileNames.map((name) => <button className={name === profileName ? "is-active" : ""} onClick={() => setProfileName(name)} key={name}>{name}</button>)}</div>
      <AgentUI profile={profile} labels={zhCN} theme="light">
        <AgentShell sidebar={profile.shell.sidebar !== "none" && <RunTree state={state}/>} sidebarLabel="Agent Runs" inspector={profile.shell.inspector !== "none" && <div className="hub-inspector-copy"><Pill>{profile.product}</Pill><strong>{state.entries.size} entries</strong><span>{statusFor(state)}</span></div>} inspectorLabel="Profile Inspector">
          <Conversation state={state} process={{ showDuration: true }} timingForRun={() => ({ sessionId: state.sessionId, runId: firstRun ?? "r-1", durationMs: 7200, spans: [] })}/>
        </AgentShell>
      </AgentUI>
    </section>
  </div>;
}

function Profiles() {
  const [selected, setSelected] = useState("workspace");
  const profile = officialAgentUIProfiles[selected];
  const state = stateFor(fixtureNameForProfile(selected));
  return <div className="hub-two-column">
    <section className="hub-panel"><SectionTitle eyebrow="PROFILE GALLERY" title="12 个产品形态，参数驱动" detail="官方 Profile 直接接入 AgentUI，不是静态截图。"/><div className="hub-profile-grid">{profileNames.map((name) => { const item = officialAgentUIProfiles[name]; return <button key={name} className={name === selected ? "is-active" : ""} onClick={() => setSelected(name)}><strong>{name}</strong><span>{item.ui.preset} · {item.ui.density}</span><small>{item.shell.layout} / {item.shell.inspector}</small></button>; })}</div></section>
    <section className="hub-panel hub-profile-detail"><Pill tone="violet">PROFILE / {selected}</Pill><h2>{selected}</h2><div className="hub-detail-grid"><div><small>Shell</small><strong>{profile.shell.layout}</strong><span>sidebar · {profile.shell.sidebar}</span><span>inspector · {profile.shell.inspector}</span></div><div><small>Presentation</small><strong>{profile.ui.preset}</strong><span>tools · {profile.ui.display.tools ?? "default"}</span><span>reasoning · {profile.ui.display.reasoning ?? "default"}</span></div><div><small>Capabilities</small><strong>{Object.values(profile.capabilities).filter(Boolean).length}</strong><span>{Object.entries(profile.capabilities).filter(([, value]) => value).map(([key]) => key).join(" · ")}</span></div></div><AgentUI profile={profile} labels={zhCN} theme="light"><Conversation state={state} /></AgentUI></section>
  </div>;
}

function TimelineDemo() {
  const [fixture, setFixture] = useState("conversation");
  const rows = useMemo(() => parseFixture(fixtures[fixture].text), [fixture]);
  const [stage, setStage] = useState(rows.length);
  const state = useMemo(() => stateFor(fixture, stage), [fixture, stage]);
  const profile = officialAgentUIProfiles[fixture === "workspace" ? "coding" : fixture === "background" ? "fleet" : "chat"];
  return <div className="hub-timeline-page"><section className="hub-panel"><div className="hub-toolbar"><div><Pill tone="green">TIME REPLAY</Pill><h2>从 queued 到 succeeded，每个阶段都能看清</h2></div><label>Fixture <select value={fixture} onChange={(event) => { setFixture(event.target.value); setStage(parseFixture(fixtures[event.target.value].text).length); }} >{Object.entries(fixtures).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></label></div><div className="hub-stage-row"><input type="range" min="1" max={rows.length} value={stage} onChange={(event) => setStage(Number(event.target.value))}/><span>{stage} / {rows.length} events</span><button onClick={() => setStage(rows.length)}>完成</button></div><div className="hub-event-summary">{rows.slice(0, stage).map((event) => <div key={event.id}><span>{relativeTime(event.createdAt, rows[0].createdAt)}</span><strong>{event.type}</strong><small>{event.data?.status ?? event.data?.name ?? "event"}</small></div>)}</div></section><section className="hub-panel hub-live-preview"><SectionTitle eyebrow="REPLAYED CORE STATE" title="真实 Conversation 渲染" detail={`${state.entries.size} entries · ${state.runs.size} runs · ${statusFor(state)}`}/><ConversationFrame profile={profile} state={state}/></section></div>;
}

function Events() {
  const events = parseFixture(optionalFixture);
  const uiTypes = eventCatalog.ui;
  return <div className="hub-events-page"><section className="hub-panel"><SectionTitle eyebrow="EVENT CATALOG" title="从协议到可见 UI 的映射" detail="左侧是 AG-UI 族，中间是 UI Kit 事件，右侧是 Runtime 扩展。"/><div className="hub-catalog-columns"><div><h3>AG-UI 1.0</h3>{Object.entries(eventCatalog.agui.reduce((groups, event) => { (groups[event.family] ??= []).push(event.name); return groups; }, {})).map(([family, names]) => <div className="hub-catalog-group" key={family}><small>{family} · {names.length}</small><p>{names.join(" · ")}</p></div>)}</div><div><h3>UI Events · {eventCatalog.counts.ui} supported</h3>{uiTypes.map((event) => <div className="hub-catalog-item" key={event.name}><Pill tone="blue">{event.name}</Pill><span>{event.description}</span></div>)}</div><div><h3>Runtime-to-UI · {eventCatalog.counts.runtimeOnly}</h3>{runtimeExtensions.map((event) => <div className="hub-catalog-item" key={event.name}><Pill tone="violet">{event.name}</Pill><span>{event.description}</span></div>)}</div></div></section><section className="hub-panel"><SectionTitle eyebrow="INSPECTOR" title="逐条查看真实事件" detail="点击序列，查看原始 data 和 projection lane。"/><EventInspector events={events}/></section></div>;
}

function Workbench() {
  const state = stateFor("workspace");
  const run = state.runs.get("one");
  const activities = workActivitiesForRun(state, "one", { includeOutput: true, includeCommentary: true, includeReasoning: true });
  return <div className="hub-workbench-page"><section className="hub-panel"><SectionTitle eyebrow="CODING / REVIEW / DATA" title="真实工作台事件，不是静态卡片" detail="Workspace fixture 直接经过 replayEvents，再交给 AgentUI 组件。"/><AgentUI profile={officialAgentUIProfiles.coding} labels={zhCN} theme="light"><AgentShell sidebar={<RunTree state={state}/>} sidebarLabel="Runs" inspector={<div className="hub-inspector-copy"><Pill tone="amber">{run?.options?.currentModeId ?? "review"}</Pill><strong>Workspace review</strong><span>{state.entries.size} events replayed</span></div>} inspectorLabel="Work Details"><Conversation state={state}/></AgentShell></AgentUI></section><div className="hub-two-column"><section className="hub-panel"><SectionTitle eyebrow="ACTIVITY STREAM" title="操作过程摘要"/><ActivityStream items={activities} searchable locale="zh"/></section><section className="hub-panel"><SectionTitle eyebrow="RUN OPTIONS" title="配置也是真实的"/><RunOptions options={run?.options} modeId={run?.options?.currentModeId} onModeChange={() => {}}/><pre className="hub-json">{JSON.stringify(run?.capabilities, null, 2)}</pre></section></div></div>;
}

function Fleet() {
  const state = stateFor("background");
  const presence = [...state.runs.values()].map((run, index) => ({ id: run.id, label: run.meta.label ?? run.id, status: run.status === "succeeded" ? "idle" : "working", phase: index ? "child" : "root" }));
  return <div className="hub-fleet-page"><section className="hub-panel"><SectionTitle eyebrow="BOT / FLEET" title="并行任务和子 Agent" detail="任务、Run Tree、Artifact 和后台执行共享同一个 ConversationState。"/><div className="hub-presence-grid">{presence.map((item) => <div key={item.id}><strong>{item.label}</strong><AgentPresence presence={item} labels={{working: "执行中", idle: "空闲"}} announce/><small>{item.id}</small></div>)}</div><AgentUI profile={officialAgentUIProfiles.fleet} labels={zhCN} theme="light"><AgentShell sidebar={<RunTree state={state}/>} sidebarLabel="Fleet runs" inspector={<div className="hub-inspector-copy"><Pill tone="green">{state.runs.size} agents</Pill><strong>Background queue</strong><span>tasks · artifacts · delegation</span></div>} inspectorLabel="Fleet Inspector"><Conversation state={state} /></AgentShell></AgentUI></section></div>;
}

function Surfaces() {
  const state = { version: 1, surfaceId: "demo-surface", sessionId: "demo", runId: "surface-run", catalogId: basicSurfaceCatalog.id, revision: 1, status: "open", tree: { id: "root", component: "Column", children: [{ id: "title", component: "Text", props: { text: "受控 Surface · Basic Catalog" } }, { id: "name", component: "TextField", props: { label: "项目名称", placeholder: "输入名称" } }, { id: "mode", component: "ChoicePicker", props: { label: "运行模式", options: [{ id: "review", label: "审阅" }, { id: "read", label: "只读" }] } }, { id: "submit", component: "Button", props: { label: "提交 Surface Action", action: "submit" } }] }, data: { mode: "review" } };
  const [action, setAction] = useState(null);
  return <div className="hub-two-column"><section className="hub-panel"><SectionTitle eyebrow="SURFACE RUNTIME" title="Catalog-scoped UI" detail="只渲染注册组件，Action 只记录并交给 Host。"/><SurfaceRenderer state={state} onAction={(value) => setAction(value)}/>{action && <div className="hub-action-log"><Pill tone="amber">ACTION RECORDED</Pill><pre>{JSON.stringify(action, null, 2)}</pre></div>}</section><section className="hub-panel"><SectionTitle eyebrow="SECURITY BOUNDARY" title="为什么它不是任意 HTML"/><div className="hub-check-list"><p>✓ Basic Catalog 校验组件名和 props</p><p>✓ Tree / data / revision 独立维护</p><p>✓ Action 不执行 JavaScript</p><p>✓ Host 负责授权、持久化和副作用</p></div><pre className="hub-json">{JSON.stringify({ catalog: basicSurfaceCatalog.id, components: [...basicSurfaceCatalog.components.keys()] }, null, 2)}</pre></section></div>;
}

function ConfigLab({ profileName, setProfileName }) {
  const [fontSize, setFontSize] = useState(15);
  const [density, setDensity] = useState("comfortable");
  const [appearance, setAppearance] = useState("chat");
  const [dark, setDark] = useState(false);
  const profile = officialAgentUIProfiles[profileName];
  const state = stateFor(fixtureNameForProfile(profileName));
  return <div className="hub-config-page"><section className="hub-panel hub-config-controls"><SectionTitle eyebrow="CONFIG LAB" title="参数组合，而不是复制产品" detail="所有控制项都会传给 AgentUI / Profile / ThemeTokens。"/><label>产品 Profile<select value={profileName} onChange={(event) => setProfileName(event.target.value)}>{profileNames.map((name) => <option key={name}>{name}</option>)}</select></label><label>外观组合<select value={appearance} onChange={(event) => setAppearance(event.target.value)}>{["chat", "search", "research", "workbench", "studio"].map((name) => <option key={name}>{name}</option>)}</select></label><label>字体大小<input type="range" min="13" max="20" value={fontSize} onChange={(event) => setFontSize(Number(event.target.value))}/><output>{fontSize}px</output></label><label>密度<select value={density} onChange={(event) => setDensity(event.target.value)}><option>comfortable</option><option>compact</option></select></label><label className="hub-check"><input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)}/> 深色主题</label><div className="hub-token-list"><Pill>fontSizeBody: {fontSize}</Pill><Pill>density: {density}</Pill><Pill>appearance: {appearance}</Pill></div></section><section className="hub-panel hub-config-preview"><SectionTitle eyebrow="LIVE OUTPUT" title="参数实时组合出的 UI"/><AgentUI profile={profile} labels={zhCN} appearance={{ ...profile.ui.appearance, ...appearancePresets[appearance] }} density={density} theme={dark ? "dark" : "light"} tokens={{ fontSizeBody: fontSize, fontSizeControl: Math.max(13, fontSize - 1), rowGap: density === "compact" ? 8 : 14, cardPadding: density === "compact" ? 10 : 16 }}><Conversation state={state}/></AgentUI></section></div>;
}

function KernelBridge() {
  const kernelSessionId = "kernel-demo-session";
  const source = useMemo(() => httpEventSource({
    initialSnapshot: true,
    page: (cursor) => `/api/demo/kernel/page?after=${encodeURIComponent(cursor ?? "0")}`,
    snapshot: () => "/api/demo/kernel/snapshot",
    stream: (cursor) => `/api/demo/kernel/stream?after=${encodeURIComponent(cursor)}`,
  }), []);
  const [live, setLive] = useState(() => ({ state: replayEvents(kernelSessionId, []), connection: "connecting" }));
  const [meta, setMeta] = useState(null);
  const [selected, setSelected] = useState(null);
  useEffect(() => {
    let active = true;
    fetch("/api/demo/kernel/meta").then((response) => response.json()).then((value) => active && setMeta(value)).catch(() => {});
    const stop = watchConversation(kernelSessionId, source, setLive, 1200);
    return () => { active = false; stop(); };
  }, [source]);
  const selectedRow = meta?.ledger?.find((row) => row.runtimeSequence === selected) ?? meta?.ledger?.at(-1);
  const connectionTone = live.connection === "connected" ? "green" : live.connection === "connecting" ? "amber" : "violet";
  return <div className="hub-kernel-page">
    <section className="hub-panel hub-kernel-hero">
      <div><Pill tone="green">KERNEL → WEB · LIVE BRIDGE</Pill><h2>从 Agent Kernel runtime.event 到网页组件</h2><p>这里走真实的 Host middleware、HTTP page、SSE 和 watchConversation。浏览器只接收经过授权的 <code>agent-ui.events/1</code>，原生 Harness 帧停留在适配器边界。</p></div>
      <div className="hub-kernel-status"><Pill tone={connectionTone}>{live.connection}</Pill><strong>{meta?.harnessId ?? "kernel"}</strong><span>{meta?.transportId ?? "host transport"}</span></div>
    </section>
    <div className="hub-metrics"><Metric value={meta?.acceptedFacts ?? "—"} label="Kernel facts"/><Metric value={meta?.emittedEvents ?? "—"} label="UI events emitted" tone="violet"/><Metric value={meta?.hostOnlyFacts ?? "—"} label="Host-only lanes" tone="amber"/><Metric value={live.state.sequence} label="Web cursor" tone="green"/></div>
    <section className="hub-panel"><SectionTitle eyebrow="MIDDLEWARE PIPELINE" title="一条可审计的承接链路" detail="每个来源序号、投影结果和 UI 游标都可追踪。"/><div className="hub-kernel-flow"><div><small>01 · Kernel</small><strong>runtime.event</strong><span>{meta?.contract ?? "agent-kernel runtime-event/1"}</span></div><b>→</b><div><small>02 · Middleware</small><strong>scope + dedup</strong><span>KernelFact → AgentEvent</span></div><b>→</b><div><small>03 · Host Web</small><strong>HTTP page / SSE</strong><span>runtime {meta?.runtimeCursor ?? "—"} · UI {meta?.uiCursor ?? "—"}</span></div><b>→</b><div><small>04 · UI Kit</small><strong>watchConversation</strong><span>{live.state.entries.size} entries rendered</span></div></div></section>
    <section className="hub-two-column"><section className="hub-panel"><SectionTitle eyebrow="SOURCE LEDGER" title="Kernel 原生事实逐条映射" detail="host-only 事件会被记录，不会直接广播给组件。"/><div className="hub-kernel-ledger">{(meta?.ledger ?? []).map((row) => <button key={row.runtimeSequence} className={row.runtimeSequence === (selectedRow?.runtimeSequence) ? "is-active" : ""} onClick={() => setSelected(row.runtimeSequence)}><span>T+{Number(row.runtimeSequence).toFixed(1)}s</span><strong>{row.type}</strong><Pill tone={row.lane === "ui" ? "green" : row.lane === "host-only" ? "amber" : "violet"}>{row.lane}</Pill><small>{row.projected.join(" · ") || "no browser event"}</small></button>)}</div></section><section className="hub-panel"><SectionTitle eyebrow="PROJECTION INSPECTOR" title="来源键与公开事件" detail="来源键由 executionId、epoch、runtimeSequence 组成。"/><div className="hub-kernel-detail"><div className="hub-detail-grid"><div><small>Source sequence</small><strong>{selectedRow?.runtimeSequence ?? "—"}</strong></div><div><small>Lane</small><strong>{selectedRow?.lane ?? "—"}</strong></div><div><small>Projected</small><strong>{selectedRow?.projected?.join(" · ") || "—"}</strong></div></div><pre className="hub-json">{JSON.stringify({ source: selectedRow?.raw, projected: selectedRow?.projected }, null, 2)}</pre></div></section></section>
    <section className="hub-panel hub-kernel-preview"><SectionTitle eyebrow="WEB OUTPUT" title="同一条 Kernel 链路最终进入 Conversation" detail={`${live.state.entries.size} entries · ${live.state.runs.size} runs · ${live.connection}`}/><ConversationFrame profile={officialAgentUIProfiles.chat} state={live.state}/></section>
  </div>;
}

function Hub() {
  const [tab, setTab] = useState("overview");
  const [profileName, setProfileName] = useState("chat");
  const tabs = [
    ["overview", "总览"], ["demos", "产品 Demo"], ["profiles", "产品形态"], ["timeline", "时间线"], ["events", "事件映射"],
    ["workbench", "Coding / Review"], ["fleet", "Bot / Fleet"], ["surfaces", "Surface"], ["kernel", "Kernel Bridge"], ["config", "配置实验室"],
  ];
  const content = tab === "overview" ? <Overview profileName={profileName} setProfileName={setProfileName} onNavigate={setTab}/> : tab === "demos" ? <ProductDemos/> : tab === "profiles" ? <Profiles/> : tab === "timeline" ? <TimelineDemo/> : tab === "events" ? <Events/> : tab === "workbench" ? <Workbench/> : tab === "fleet" ? <Fleet/> : tab === "surfaces" ? <Surfaces/> : tab === "kernel" ? <KernelBridge/> : <ConfigLab profileName={profileName} setProfileName={setProfileName}/>;
  return <div className="hub-app">
    <aside className="hub-sidebar"><div className="hub-brand"><div className="hub-brand-mark">AU</div><div><strong>Agent UI Kit</strong><small>Product Demo Hub</small></div></div><nav>{tabs.map(([id, label]) => <button data-tab={id} className={tab === id ? "is-active" : ""} key={id} onClick={() => setTab(id)}><span>{String(Number(tabs.findIndex(([key]) => key === id) + 1)).padStart(2, "0")}</span>{label}</button>)}</nav><div className="hub-sidebar-foot"><Pill tone="green">LOCAL BUILD</Pill><small>Core · React · Vue · Surfaces</small><small>agent-ui.events/1</small></div></aside>
    <main className="hub-main"><header className="hub-topbar"><div><span className="hub-breadcrumb">UI KIT / {tabs.find(([id]) => id === tab)?.[1]}</span><h1>{tabs.find(([id]) => id === tab)?.[1]}</h1></div><div className="hub-top-actions"><Pill tone="blue">v0.25.0-rc.3</Pill><span className="hub-live-dot">● live replay</span></div></header>{content}<footer className="hub-footer"><span>Built from <strong>dist/react</strong> + <strong>dist/core</strong></span><span>Runtime → Core → UI Surface</span></footer></main>
  </div>;
}

export { Hub };

createRoot(document.getElementById("app")).render(<Hub/>);
