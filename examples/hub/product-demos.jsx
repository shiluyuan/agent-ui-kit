import React, { useState } from "react";

// These are the repository's original demos. The Hub only supplies navigation.
// The actual page is loaded from the legacy build route so its DOM, CSS and
// interactions remain the source demo instead of a visual recreation.
const experiences = [
  ["agent", "Agent Demo", "原始助手工作台", "chat"],
  ["designer", "Designer", "原始界面配置器", "design"],
  ["workbench", "Workbench", "原始工作台回放", "workbench"],
  ["solo", "Solo Lab", "原始 Agent Studio", "data"],
  ["starter", "Starter", "原始 Copilot Starter", "copilot"],
  ["workspace", "Workspace", "原始多会话工作台", "workspace"],
  ["devtools", "Devtools", "原始事件调试器", "replay"],
];

function LegacyDemoFrame({ id, title }) {
  return <iframe
    className="hub-legacy-demo-frame"
    title={title}
    src={`/legacy/${id}/`}
    loading="eager"
  />;
}

export function ProductDemos() {
  const [active, setActive] = useState("agent");
  return <div className="hub-product-demos">
    <section className="hub-product-demos-hero">
      <div>
        <span className="hub-legacy-kicker">ORIGINAL DEMOS · ONE FRONTEND</span>
        <h2>原来的 Demo，完整保留在同一个页面</h2>
        <p>这里不重画产品界面。每个 Tab 直接加载仓库原来的 HTML、CSS、构建产物和交互。</p>
      </div>
      <div className="hub-product-demos-count"><strong>{experiences.length}</strong><span>original demos</span><small>same source · same behavior</small></div>
    </section>
    <nav className="hub-product-demo-nav" aria-label="原始产品 Demo">
      <div className="hub-product-mini-label">ORIGINAL PRODUCT EXPERIENCES</div>
      {experiences.map(([id, name, subtitle, icon]) => <button key={id} data-demo={id} className={active === id ? "is-active" : ""} onClick={() => setActive(id)}>
        <span className={`hub-demo-icon hub-demo-icon-${icon}`}>{id === "agent" ? "✦" : id === "designer" ? "⌘" : id === "workbench" ? "▦" : id === "solo" ? "◒" : id === "starter" ? "◫" : id === "workspace" ? "▤" : "⌁"}</span>
        <span><strong>{name}</strong><small>{subtitle}</small></span><b>↗</b>
      </button>)}
    </nav>
    <section className="hub-legacy-demo-stage" aria-label="原始 Demo 页面">
      {experiences.map(([id, name]) => <div className={active === id ? "hub-legacy-demo-pane is-active" : "hub-legacy-demo-pane"} key={id}>
        <LegacyDemoFrame id={id} title={`${name} 原始 Demo`} />
      </div>)}
    </section>
  </div>;
}
