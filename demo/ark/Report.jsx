import { useState } from "react";
import {
  ArrowDownToLine,
  X,
  ChevronRight,
  CalendarDays,
  FileSpreadsheet,
  ArrowUpRight,
  ChartNoAxesCombined,
  Table2,
  ArrowLeft,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { dataset, summarize } from "./metrics.mjs";
import { saveFile } from "./config.js";
export const money = (n) => "¥" + n.toLocaleString("en-US");
const fmt = (n) => n.toLocaleString("en-US");
const days = [...new Set(dataset.rows.map((r) => r.date))].map((date) => ({
  date,
  ...summarize(dataset.rows.filter((r) => r.date === date)),
}));
const colors = ["#496dff", "#30b89d", "#a078ee", "#f4a74d"];
export function Icon({ label, children, className = "", ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={"icon " + className}
      {...props}
    >
      {children}
    </button>
  );
}
export function Doc({ sheet = false }) {
  return (
    <span className={"doc " + (sheet ? "green" : "")}>
      <svg viewBox="0 0 34 40" width="32" height="38" fill="none">
        <path d="M4 6Q4 2 8 2H21L31 12V34Q31 38 27 38H8Q4 38 4 34Z" fill="currentColor" />
        <path d="M21 2v6q0 4 4 4h6" fill="#fff" opacity=".58" />
        {sheet ? (
          <g stroke="white" strokeWidth="1.5">
            <rect x="10" y="17" width="15" height="13" rx="1" />
            <path d="M10 21H25M10 25.5H25M15 21V30" />
          </g>
        ) : (
          <path
            d="M11 29v-6m6 6V16m6 13v-9"
            stroke="white"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        )}
      </svg>
    </span>
  );
}
export function FileCard({ source = false, onClick, chosen = false }) {
  return (
    <button
      className={"filecard " + (chosen ? "chosen" : "")}
      onClick={onClick}
      data-id={source ? "file" : "brief"}
    >
      <Doc sheet={source} />
      <span className="grow">
        <b>{source ? dataset.name : "渠道投放周报"}</b>
        <small>
          {source ? "CSV  ·  28 条记录  ·  4 个渠道" : "交互简报  ·  12 月 14 日至 20 日"}
        </small>
      </span>
      {source ? (
        <ChevronRight size={16} />
      ) : (
        <span className="openlink">
          查看
          <ArrowUpRight size={14} />
        </span>
      )}
    </button>
  );
}
const Xpos = (i) => 40 + 56 * i;
const Ypos = (n, ymax) => 150 - (n / ymax) * 134;
const pathFor = (series, top) =>
  series
    .map((n, i) => {
      const x = Xpos(i),
        y = Ypos(n, top);
      if (i === 0) return "M" + x + "," + y;
      return (
        "C" +
        (x - 30) +
        "," +
        Ypos(series[i - 1], top) +
        " " +
        (x - 26) +
        "," +
        y +
        " " +
        x +
        "," +
        y
      );
    })
    .join(" ");
function Chart({ channel }) {
  const [hover, set] = useState(null);
  const data = channel ? dataset.rows.filter((r) => r.channel === channel) : days;
  const top = channel ? Math.ceil(Math.max(...data.map((d) => d.revenue)) / 4000) * 4000 : 80000;
  const h = hover == null ? null : data[hover];
  const fields = [
    ["revenue", "#4f6fff", "成交额"],
    ["spend", "#20b697", "投放花费"],
  ];
  return (
    <section className="trend">
      <div className="row spread">
        <h3>{channel || ""}投放趋势</h3>
        <div className="legend">
          {fields.map(([k, c, n]) => (
            <span key={k}>
              <i style={{ background: c }} />
              {n}
            </span>
          ))}
        </div>
      </div>
      <div
        className="chart"
        onPointerLeave={() => set(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          set(
            Math.max(
              0,
              Math.min(6, Math.round((((e.clientX - r.left) * 400) / r.width - 40) / 56)),
            ),
          );
        }}
        tabIndex={0}
        aria-label="每日花费及成交额趋势，使用左右键切换日期"
        onBlur={() => set(null)}
        onKeyDown={(e) => {
          if (["ArrowLeft", "ArrowRight"].includes(e.key))
            set(Math.min(6, Math.max(0, (hover ?? 3) + (e.key === "ArrowLeft" ? -1 : 1))));
        }}
      >
        <svg viewBox="0 0 400 180" style={{ width: "100%", display: "block" }}>
          <defs>
            {fields.map(([k, c]) => (
              <linearGradient key={k} id={k} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor={c} stopOpacity=".23" />
                <stop offset="1" stopColor={c} stopOpacity=".015" />
              </linearGradient>
            ))}
          </defs>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i} transform={"translate(0 " + Ypos((top * i) / 4, top) + ")"}>
              <line x1={40} x2={376} stroke="var(--line)" strokeDasharray={i ? "3 3" : "none"} />
              <text x="0" dy="4">
                {i === 0 ? "0" : (top * i) / 4000 + "k"}
              </text>
            </g>
          ))}
          {data.map((d, i) => (
            <text key={i} x={Xpos(i)} y={173} textAnchor="middle">
              {d.date.slice(5).replace("-", "/")}
            </text>
          ))}
          {h && (
            <line
              x1={Xpos(hover)}
              x2={Xpos(hover)}
              y1={12}
              y2={150}
              stroke="var(--muted)"
              strokeDasharray="3 3"
            />
          )}
          {fields.map(([k, c]) => {
            const path = pathFor(
              data.map((d) => d[k]),
              top,
            );
            return (
              <g key={k}>
                <path d={path + " V150H40Z"} fill={"url(#" + k + ")"} />
                <path d={path} fill="none" stroke={c} strokeWidth="2.5" strokeLinecap="round" />
                {data.map((d, i) => (
                  <circle
                    key={i}
                    cx={Xpos(i)}
                    cy={Ypos(d[k], top)}
                    r={hover === i ? 4.6 : 3}
                    fill={hover === i ? c : "var(--bg)"}
                    stroke={hover === i ? "white" : c}
                    strokeWidth="2"
                  />
                ))}
              </g>
            );
          })}
        </svg>
        {h && (
          <div
            className="tip"
            style={{
              left: hover < 4 ? Xpos(hover) / 4 + 3 + "%" : undefined,
              right: hover >= 4 ? 103 - Xpos(hover) / 4 + "%" : undefined,
            }}
          >
            <b>12 月 {14 + hover} 日</b>
            {fields.map(([k, c, n]) => (
              <div key={k}>
                <i style={{ background: c }} />
                {n}
                <strong>{money(h[k])}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
function Summary({ setTab }) {
  const [channel, choose] = useState();
  const n = dataset.totals;
  return (
    <>
      <div className="intro">
        <h2>渠道投放周报</h2>
        <div className="row muted">
          <CalendarDays size={14} />
          2026 年 12 月 14 日 – 20 日<span className="dot" />4 个渠道
        </div>
      </div>
      <div className="stats">
        {[
          ["总成交额", money(n.revenue)],
          ["投放花费", money(n.spend)],
          ["整体 ROI", n.roi.toFixed(2)],
        ].map(([l, v]) => (
          <div key={l}>
            <small>{l}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <Chart channel={channel} />
      <div className="row spread subhead">
        <h3>渠道表现</h3>
        {channel ? (
          <button onClick={() => choose(null)} className="link">
            <ArrowLeft size={12} /> 全部渠道
          </button>
        ) : (
          <small>按 ROI 排序</small>
        )}
      </div>
      <div className="ranking">
        <div className="rank labels">
          <span>渠道</span>
          <span>花费</span>
          <span>成交额</span>
          <span>ROI</span>
        </div>
        {dataset.channels.map(({ channel: name, spend, revenue, roi }, i) => (
          <button
            key={name}
            title={"查看" + name + "投放趋势"}
            className={"rank " + (channel === name ? "selected" : "")}
            onClick={() => choose(channel === name ? null : name)}
          >
            <span>
              <i style={{ background: colors[i] }} />
              {name}
            </span>
            <span>{money(spend)}</span>
            <span>{money(revenue)}</span>
            <span className="bar">
              <i style={{ width: (roi / 3.76) * 54 + "%", background: colors[i] }} />
              {roi.toFixed(2)}
            </span>
          </button>
        ))}
      </div>
      <button className="source-link" onClick={() => setTab("data")}>
        <FileSpreadsheet size={16} />
        {dataset.name}
        <small className="grow">28 行 · 示例数据</small>
        <ChevronRight size={14} />
      </button>
      <div className="legendnote">ROI 按成交额 ÷ 投放花费计算，未扣除商品成本。</div>
    </>
  );
}
function Table() {
  const [chosen, select] = useState("");
  return (
    <>
      <div className="intro">
        <h2>{dataset.name}</h2>
        <div className="row muted">
          示例数据
          <span className="dot" />
          按日汇总
          <span className="dot" />
          金额单位为元
        </div>
      </div>
      <div className="filter">
        {["", ...dataset.channels.map((c) => c.channel)].map((k) => (
          <button className={chosen === k ? "current" : ""} onClick={() => select(k)} key={k}>
            {k || "全部"}
          </button>
        ))}
      </div>
      <table className="source">
        <thead>
          <tr>
            {["日期", "渠道", "花费", "成交额", "订单"].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {dataset.rows
            .filter((r) => !chosen || chosen === r.channel)
            .map(({ date, channel, spend, revenue, orders }, i) => (
              <tr key={i}>
                <td>{date.slice(5).replace("-", "/")}</td>
                <td>{channel}</td>
                <td>{fmt(spend)}</td>
                <td>{fmt(revenue)}</td>
                <td>{orders}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </>
  );
}
export function Report({ tab, setTab, available, turns }) {
  const [full, toggle] = useState(false);
  const report = tab === "brief" && available;
  function download() {
    if (!report)
      return saveFile(
        dataset.name,
        "\uFEFF日期,渠道,投放花费,成交额,订单数\r\n" +
          dataset.rows.map((r) => Object.values(r).join(",")).join("\r\n"),
        "text/csv",
      );
    const header =
      "# 渠道投放周报\n\n2026.12.14 – 12.20 · 示例数据\n\n| 渠道 | 花费（元） | 成交额（元） | 订单 | ROI |\n| --- | ---: | ---: | ---: | ---: |\n";
    const body = [...dataset.channels, { channel: "合计", ...dataset.totals }]
      .map((r) => "| " + Object.values(r).join(" | ") + " |")
      .join("\n");
    saveFile(
      "渠道投放周报.md",
      header +
        body +
        "\n\nROI = 成交额 ÷ 投放花费，非利润率。\n\n" +
        turns.map((t) => "## " + t.question + "\n\n" + t.answer).join("\n\n"),
      "text/markdown",
    );
  }
  return (
    <aside className={"panel " + (full ? "full" : "")} aria-label="工作台">
      <header className="panelbar">
        <div className="tabs">
          {available && (
            <button className={report ? "on" : ""} onClick={() => setTab("brief")}>
              <ChartNoAxesCombined size={16} />
              分析报告
            </button>
          )}
          <button className={!report ? "on" : ""} onClick={() => setTab("data")}>
            <Table2 size={15} />
            源数据
          </button>
        </div>
        <div className="row tight">
          <Icon onClick={download} label={report ? "下载 Markdown 周报" : "下载 CSV 明细"}>
            <ArrowDownToLine />
          </Icon>
          <Icon onClick={() => toggle(!full)} label={full ? "还原" : "放大"}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </Icon>
          <Icon onClick={() => setTab(null)} label="关闭工作台">
            <X />
          </Icon>
        </div>
      </header>
      <div className="sheet" key={tab}>
        {report ? <Summary setTab={setTab} /> : <Table />}
      </div>
    </aside>
  );
}
