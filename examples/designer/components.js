import {
  workspaceComponents,
  workspaceLabels,
  mountDataWorkspace,
} from "@shiluyuan/agent-ui-kit/core";
export function controls(root, design, change) {
  const enabled = design.components ?? workspaceComponents;
  root.replaceChildren();
  const tip = document.createElement("p");
  tip.textContent = "勾选组件并调整展示顺序。预览使用合成数据。";
  root.append(tip);
  for (const key of [
    ...enabled,
    ...workspaceComponents.filter((k) => !enabled.includes(k)),
  ]) {
    const row = document.createElement("div");
    row.className = "component-row";
    const label = document.createElement("label"),
      box = document.createElement("input");
    box.type = "checkbox";
    box.checked = enabled.includes(key);
    box.onchange = () =>
      change({
        components: box.checked
          ? [...enabled, key]
          : enabled.filter((k) => k !== key),
      });
    label.append(box, workspaceLabels[key]);
    row.append(label);
    for (const step of [-1, 1]) {
      const b = document.createElement("button"),
        i = enabled.indexOf(key),
        to = i + step;
      b.textContent = step === -1 ? "↑" : "↓";
      b.setAttribute(
        "aria-label",
        (step === -1 ? "上移" : "下移") + workspaceLabels[key],
      );
      b.disabled = i < 0 || to < 0 || to >= enabled.length;
      b.onclick = () => {
        const next = [...enabled];
        next.splice(i, 1);
        next.splice(to, 0, key);
        change({ components: next });
      };
      row.append(b);
    }
    root.append(row);
  }
}
const data = {
  columns: ["月份", "正式投诉", "引导投诉"],
  rows: [
    ["1 月", 86, 44],
    ["2 月", 72, 38],
    ["3 月", 89, 52],
    ["4 月", 106, 58],
    ["5 月", 97, 66],
    ["6 月", 114, 72],
  ],
};
export function sample(root, design) {
  if (!design.components?.length && design.components) {
    root.textContent = "尚未选择组件";
    return () => root.replaceChildren();
  }
  return mountDataWorkspace(root, {
    design,
    data,
    filters: [0],
    definitions: [
      { name: "统计口径", definition: "按受理月份统计，按工单编号去重。" },
    ],
    references: [
      {
        title: "投诉分类规则",
        location: "服务手册 · 第 3 节",
        excerpt:
          "正式投诉与引导投诉按首次登记类型归类。同一工单多次流转只计一次。",
      },
    ],
    sql: "SELECT * FROM demo LIMIT 6",
    query: async (sql) => {
      const match =
        /^\s*select\s+\*\s+from\s+demo(?:\s+limit\s+(\d+))?\s*;?\s*$/i.exec(
          sql,
        );
      if (!match) throw Error();
      return { ...data, rows: data.rows.slice(0, Number(match[1] ?? 6)) };
    },
    files: [
      {
        name: "数据字典.txt",
        kind: "text",
        content: new Blob([
          "month    受理月份\nformal   正式投诉工单数\nguided   引导投诉工单数",
        ]),
      },
    ],
    changes: [
      {
        path: "metrics.sql",
        before: "SELECT count(*) FROM tickets",
        after: "SELECT count(distinct id) FROM tickets",
      },
      {
        path: "scope.ts",
        before: "const scope = 'all'",
        after: "const scope = 'formal'",
      },
    ],
    comment: async () => {},
  });
}
