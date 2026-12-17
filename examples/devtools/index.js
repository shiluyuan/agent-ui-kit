import "./style.css";
import { createTrace, exportTrace, inspect } from "./trace.js";

function ms(value) {
  if (value == null) return "—";
  if (value < 1000) return value + " ms";
  if (value < 60000) return (value / 1000).toFixed(2) + " s";
  if (value < 3600000) return (value / 60000).toFixed(1) + " min";
  if (value < 86400000) return (value / 3600000).toFixed(1) + " h";
  return Math.floor(value / 86400000) + " d";
}
const sourceNames = {
  live: "实时",
  history: "历史",
  replay: "重放",
  duplicate: "重复",
  conflict: "冲突",
};
function el(tag, name, label = "") {
  const node = document.createElement(tag);
  node.className = name;
  node.textContent = label;
  return node;
}

function line(row) {
  const node = el("li", "aid-line");
  const source = row.mark ?? row.source;
  node.dataset.source = source;
  const identity = el(
    "span",
    "aid-id",
    row.session + (row.run ? " · " + row.run : ""),
  );
  identity.append(el("small", "", "#" + row.sequence));
  const type = el("span", "aid-type", row.type);
  if (row.status || row.role || row.mark)
    type.append(
      el(
        "small",
        "",
        [row.status || row.role, row.mark && sourceNames[row.source]]
          .filter(Boolean)
          .join(" · "),
      ),
    );
  node.append(
    identity,
    type,
    el("span", "aid-ms", ms(row.delay)),
    el("span", "aid-source", sourceNames[source]),
  );
  return node;
}

export function mountDevtools() {
  const trace = createTrace();
  const root = el("div", "agent-inspect");
  const panel = el("section", "aid-panel");
  panel.setAttribute("aria-label", "事件调试");
  panel.hidden = true;
  function button(label, action, name = "") {
    const node = el("button", name, label);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }
  const trigger = button(
    "调试",
    () => {
      panel.hidden = false;
      trigger.hidden = true;
      update();
      filter.focus();
    },
    "aid-toggle",
  );
  trigger.setAttribute("aria-label", "打开事件调试");
  function close() {
    panel.hidden = true;
    trigger.hidden = false;
    trigger.focus();
  }
  const dismiss = button("×", close, "aid-close");
  dismiss.setAttribute("aria-label", "关闭事件调试");
  const state = el("span", "aid-state");
  const header = el("header", "aid-controls");
  header.append(
    el("strong", "", "事件调试"),
    state,
    button("导出 JSON", download),
    button("清空", () => {
      trace.clear();
      filter.value = "";
      resume();
    }),
    dismiss,
  );
  const filter = el("select", "aid-filter");
  filter.setAttribute("aria-label", "筛选会话");
  filter.addEventListener("change", () => {
    cursor = Infinity;
    update();
  });
  const hold = button("暂停", () => (frozen ? resume() : pause()), "aid-hold");
  const rewind = button("从头", () => pause(1));
  const prev = button("上一步", () => pause(cursor - 1));
  const next = button("下一步", () => pause(cursor + 1));
  const controls = el("div", "aid-controls");
  controls.append(filter, hold, rewind, prev, next);
  const stats = el("div", "aid-stats");
  const caption = el("div", "aid-line aid-caption");
  for (const label of ["会话 / 序号", "事件 · 最新在上", "延迟", "来源"])
    caption.append(el("span", "", label));
  const list = el("ol", "aid-events");
  list.tabIndex = 0;
  list.setAttribute("aria-label", "事件时间线");
  const footer = el("footer", "");
  panel.append(header, controls, stats, caption, list, footer);
  root.append(trigger, panel);
  document.body.append(root);

  let frozen,
    cursor = Infinity,
    frame = 0,
    pending = 0;
  function pause(position = Infinity) {
    frozen ??= trace.snapshot();
    cursor = position;
    update();
  }
  function resume() {
    frozen = null;
    cursor = Infinity;
    pending = 0;
    update();
  }
  function download() {
    const { result, omitted } = update();
    const blob = new Blob(
      [JSON.stringify(exportTrace(result, omitted), null, 2)],
      {
        type: "application/json",
      },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "agent-diagnostic.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function status() {
    state.textContent = frozen
      ? "暂停" + (pending ? " +" + pending : "")
      : "记录中";
    state.dataset.paused = String(Boolean(frozen));
  }
  function update() {
    status();
    const { events, omitted } = frozen ?? trace.snapshot();
    const sessions = [...new Set(events.map((row) => row.session))];
    const selected = filter.value;
    // Eviction should never silently widen a session-scoped download.
    const evicted = selected && !sessions.includes(selected);
    if (evicted) sessions.push(selected);
    if (
      sessions.length !== filter.options.length - 1 ||
      sessions.some((id, i) => id !== filter.options[i + 1].value)
    ) {
      filter.replaceChildren(
        new Option("全部会话", ""),
        ...sessions.map((id) => new Option(id, id)),
      );
      filter.value = selected;
    }
    const visible = filter.value
      ? events.filter((e) => e.session === filter.value)
      : events;
    cursor = frozen ? Math.min(cursor, visible.length) : visible.length;
    hold.textContent = frozen ? "继续" : "暂停";
    rewind.disabled = prev.disabled = cursor <= 1;
    next.disabled = cursor >= visible.length;
    const result = inspect(visible.slice(0, cursor));
    const { rows, metrics: m } = result;
    const run = m.run ? " · " + m.run : "";
    stats.replaceChildren(
      ...[
        ["首字" + run, ms(m.firstMs)],
        ["总耗时" + run, ms(m.durationMs)],
        ["延迟 P95", ms(m.delayP95Ms)],
        ["重复 / 冲突", m.duplicates + " / " + m.conflicts],
      ].map(([label, value]) => {
        const cell = el("div", "", label);
        cell.append(el("strong", "", value));
        return cell;
      }),
    );

    // Only mount a short tail. Stepping backwards reveals earlier rows.
    const tail = rows.slice(-100).reverse();
    const old = new Map(
      Array.from(list.children, (node) => [node.dataset.key, node]),
    );
    const nodes = tail.map((row) => {
      const key = row.n + "-" + (row.mark || row.source);
      const node = old.get(key) || line(row);
      node.dataset.key = key;
      return node;
    });
    list.replaceChildren(
      ...(nodes.length
        ? nodes
        : [
            el(
              "li",
              "aid-empty",
              evicted
                ? "此会话的记录已淘汰，请切换会话"
                : "等待事件 · 发送一条消息开始记录",
            ),
          ]),
    );
    footer.textContent =
      cursor +
      " / " +
      visible.length +
      " 条 · 去重后 " +
      m.unique +
      (omitted ? " · 已淘汰 " + omitted : "") +
      (cursor > 100 ? " · 展示最近 100 条" : "") +
      " · 仅元数据";
    return { result, omitted };
  }
  function onEvent(event) {
    if (!trace.record(event.detail)) return;
    if (frozen) pending++;
    if (!frame && !panel.hidden)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!panel.hidden) frozen ? status() : update();
      });
  }
  function escape(event) {
    if (event.key === "Escape" && !panel.hidden && !event.defaultPrevented)
      close();
  }
  window.addEventListener("agent:diagnostic", onEvent);
  window.addEventListener("keydown", escape);
  return () => {
    window.removeEventListener("agent:diagnostic", onEvent);
    window.removeEventListener("keydown", escape);
    cancelAnimationFrame(frame);
    root.remove();
    trace.clear();
    frozen = null;
  };
}
