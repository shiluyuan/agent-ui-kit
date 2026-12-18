export type Cell = string | number | boolean | null;
export interface Dataset {
  columns: readonly string[];
  rows: readonly (readonly Cell[])[];
}
export function validateDataset(data: Dataset) {
  if (
    !Array.isArray(data.columns) ||
    !data.columns.length ||
    data.columns.length > 256 ||
    !data.columns.every((s) => typeof s === "string") ||
    !Array.isArray(data.rows) ||
    data.rows.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== data.columns.length ||
        row.some(
          (v) =>
            v !== null &&
            typeof v !== "string" &&
            typeof v !== "boolean" &&
            !Number.isFinite(v),
        ),
    )
  )
    throw TypeError("Invalid rectangular dataset");
  return data;
}
export function datasetCsv(data: Dataset) {
  validateDataset(data);
  const cell = (v: Cell) => {
    const raw = String(v ?? "");
    const text =
      typeof v === "string" &&
      /^[\s\u0000-\u001f\ufeff]*[=+@\-＝＋＠－]|^[\r\t\n]/u.test(raw)
        ? "'" + raw
        : raw;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return (
    "\ufeff" +
    [data.columns, ...data.rows]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}
export function html<K extends keyof HTMLElementTagNameMap>(
  root: HTMLElement,
  tag: K,
  text = "",
  cls = "",
) {
  const el = root.ownerDocument.createElement(tag);
  el.textContent = text;
  el.className = cls;
  root.append(el);
  return el;
}
export function action(root: HTMLElement, label: string, fn: () => void) {
  const b = html(root, "button", label);
  b.type = "button";
  b.onclick = fn;
  return b;
}
export function table(root: HTMLElement, data: Dataset) {
  validateDataset(data);
  const tools = html(root, "div", "", "dw-tools"),
    input = html(tools, "input"),
    count = html(tools, "span");
  input.placeholder = "筛选当前表";
  input.setAttribute("aria-label", input.placeholder);
  let rows = data.rows.slice(),
    column = -1,
    direction = 1;
  action(tools, "导出 CSV", () => {
    const a = root.ownerDocument.createElement("a");
    const url = URL.createObjectURL(
      new Blob([datasetCsv({ ...data, rows })], {
        type: "text/csv;charset=utf-8",
      }),
    );
    a.download = "results.csv";
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  });
  const scroll = html(root, "div", "", "dw-scroll"),
    grid = html(scroll, "table"),
    head = html(html(grid, "thead"), "tr"),
    body = html(grid, "tbody");
  grid.style.setProperty("--dw-width", data.columns.length * 132 + "px");
  const height = 32;
  const headers = data.columns.map((name, index) => {
    const th = html(head, "th");
    action(th, name, () => {
      direction = column === index ? -direction : 1;
      column = index;
      refresh();
    });
    return th;
  });
  function render() {
    const from = Math.max(0, Math.floor(scroll.scrollTop / height) - 5),
      to = Math.min(from + 24, rows.length);
    body.replaceChildren();
    const spacer = (n: number) => {
      if (n <= 0) return;
      const tr = html(body, "tr");
      tr.setAttribute("aria-hidden", "true");
      const td = html(tr, "td", "", "dw-pad");
      td.colSpan = data.columns.length;
      td.style.height = n * height + "px";
    };
    spacer(from);
    for (let i = from; i < to; i++) {
      const tr = html(body, "tr");
      tr.setAttribute("aria-rowindex", String(i + 2));
      for (const v of rows[i]) {
        const td = html(tr, "td", String(v ?? ""));
        td.title = td.textContent ?? "";
      }
    }
    spacer(rows.length - to);
  }
  function refresh() {
    const q = input.value.trim().toLocaleLowerCase();
    rows = data.rows.filter(
      (row) =>
        !q ||
        row.some((v) =>
          String(v ?? "")
            .toLocaleLowerCase()
            .includes(q),
        ),
    );
    if (column >= 0)
      rows.sort((a, b) => {
        const x = a[column],
          y = b[column];
        return (
          direction *
          (typeof x === "number" && typeof y === "number"
            ? x - y
            : String(x ?? "").localeCompare(String(y ?? ""), "zh", {
                numeric: true,
              }))
        );
      });
    headers.forEach((th, i) =>
      th.setAttribute(
        "aria-sort",
        column !== i ? "none" : direction === 1 ? "ascending" : "descending",
      ),
    );
    count.textContent = rows.length + " 行";
    grid.setAttribute("aria-rowcount", String(rows.length + 1));
    scroll.scrollTop = 0;
    render();
  }
  scroll.onscroll = render;
  input.oninput = refresh;
  refresh();
}
export type ChartKind = "line" | "bar" | "pie" | "mixed";
export function chart(root: HTMLElement, data: Dataset, kind: ChartKind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = root.ownerDocument.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 540 192");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", data.columns.join(" / "));
  const colors = [
    "#3268dc",
    "#099988",
    "#a061c9",
    "#c97528",
    "#3a8cb8",
    "#a65570",
  ];
  const rows = data.rows.slice(0, 60);
  const series = data.columns
    .slice(1, 7)
    .map((_, i) => i + 1)
    .filter(
      (i) => rows.length && rows.every((row) => typeof row[i] === "number"),
    );
  if (!series.length) {
    html(root, "p", "没有可绘制的数值列");
    return;
  }
  function mark(
    tag: string,
    attrs: Record<string, number | string>,
    title?: string,
  ) {
    const el = svg.ownerDocument.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (title) {
      const tip = svg.ownerDocument.createElementNS(ns, "title");
      tip.textContent = title;
      el.append(tip);
    }
    svg.append(el);
    return el;
  }
  const legend = html(root, "div", "", "dw-legend");
  const label = (s: string, i: number) => {
    html(legend, "span", "● " + s).style.color = colors[i % colors.length];
  };
  if (kind === "pie") {
    const values = rows.map((r) => Number(r[series[0]])),
      sum = values.reduce((a, b) => a + b, 0);
    if (sum <= 0 || values.some((v) => v < 0) || !Number.isFinite(sum)) {
      html(root, "p", "饼图需要非负数和正合计");
      return;
    }
    let offset = 0;
    values.forEach((n, i) => {
      const pct = (n / sum) * 100,
        title = String(rows[i][0]) + " · " + pct.toFixed(1) + "%";
      mark(
        "circle",
        {
          cx: 270,
          cy: 96,
          r: 66,
          fill: "none",
          stroke: colors[i % 6],
          "stroke-width": 36,
          pathLength: 100,
          "stroke-dasharray": pct + " " + (100 - pct),
          "stroke-dashoffset": -offset,
          transform: "rotate(-90 270 96)",
        },
        title,
      );
      label(title, i);
      offset += pct;
    });
    mark("text", { x: 270, y: 100, "text-anchor": "middle" }).textContent =
      data.columns[series[0]];
  } else {
    const vals = series.flatMap((i) => rows.map((r) => Number(r[i]))),
      lo = Math.min(0, ...vals),
      hi = Math.max(0, ...vals);
    const y = (v: number) => 164 - ((v - lo) / (hi - lo || 1)) * 144,
      w = 472 / rows.length,
      x = (i: number) => 56 + w * (i + 0.5);
    for (const tick of new Set([lo, hi, (hi + lo) / 2])) {
      mark("line", {
        x1: 56,
        x2: 528,
        y1: y(tick),
        y2: y(tick),
        stroke: "#d8e0ef",
      });
      mark("text", {
        x: 51,
        y: y(tick) + 4,
        "text-anchor": "end",
      }).textContent = String(+tick.toPrecision(4));
    }
    rows.forEach((r, i) => {
      if (i % Math.ceil(rows.length / 8) === 0)
        mark("text", { x: x(i), y: 183, "text-anchor": "middle" }).textContent =
          String(r[0]).slice(0, 7);
    });
    series.forEach((j, i) => {
      const color = colors[i],
        line = kind === "line" || (kind === "mixed" && i > 0);
      label(data.columns[j], i);
      if (line)
        mark("polyline", {
          fill: "none",
          stroke: color,
          "stroke-width": 2,
          points: rows.map((r, k) => x(k) + "," + y(Number(r[j]))).join(" "),
        });
      rows.forEach((r, k) => {
        const v = Number(r[j]),
          title = [r[0], data.columns[j], v].join(" · "),
          width = (w * 0.7) / (kind === "mixed" ? 1 : series.length);
        if (line)
          mark("circle", { cx: x(k), cy: y(v), r: 3, fill: color }, title);
        else
          mark(
            "rect",
            {
              x: x(k) - 0.35 * w + i * width,
              y: Math.min(y(0), y(v)),
              width: width * 0.94,
              height: Math.abs(y(v) - y(0)),
              fill: color,
              rx: 1.5,
            },
            title,
          );
      });
    });
  }
  root.append(svg);
  if (data.rows.length > 60 || data.columns.length > 7)
    html(root, "small", "图表最多展示前 60 行、前 6 个指标。完整结果见表格。");
}
