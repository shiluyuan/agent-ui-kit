import {
  workspaceComponents,
  createAgentDesign,
  type AgentDesign,
  type WorkspaceComponent,
} from "../core/agent-design.js";
import { compareLines } from "../core/decisions.js";
import { sqlCodeView } from "../core/evidence.js";
import {
  action,
  chart,
  html,
  table,
  validateDataset,
  type Dataset,
  type ChartKind,
} from "./data.js";
import { renderPdf, type PdfLoader } from "./pdf.js";
import { officePreview } from "./office.js";
export { datasetCsv, type Cell, type Dataset, type ChartKind } from "./data.js";
export interface LineNote {
  path: string;
  side: "before" | "after";
  line: number;
  body: string;
}
export interface WorkspaceOptions {
  design?: AgentDesign;
  pdf?: PdfLoader;
  data?: Dataset;
  chart?: ChartKind;
  filters?: readonly number[];
  references?: readonly {
    title: string;
    excerpt: string;
    location?: string;
    open?: () => void;
  }[];
  definitions?: readonly { name: string; definition: string }[];
  sql?: string;
  query?: (sql: string, signal: AbortSignal) => Promise<Dataset>;
  files?: readonly {
    name: string;
    kind: "text" | "pdf" | "image" | "xlsx" | "docx";
    content: Blob;
  }[];
  changes?: readonly { path: string; before: string; after: string }[];
  comments?: readonly LineNote[];
  comment?: (value: LineNote, signal: AbortSignal) => Promise<void>;
}
export const workspaceLabels: Record<WorkspaceComponent, string> = {
  filters: "筛选条件与计算口径",
  references: "参考依据",
  chart: "图表",
  table: "数据明细",
  sql: "SQL 查询台",
  files: "文件预览",
  review: "代码审阅",
};
function select(
  parent: HTMLElement,
  title: string,
  names: string[],
  change: (index: number) => void,
) {
  const input = html(parent, "select");
  input.setAttribute("aria-label", title);
  for (const name of names) html(input, "option", name);
  input.onchange = () => change(input.selectedIndex);
  return input;
}
function queryPanel(
  parent: HTMLElement,
  o: WorkspaceOptions,
  signal: AbortSignal,
) {
  const input = html(parent, "textarea", o.sql);
  input.setAttribute("aria-label", "SQL");
  input.rows = 3;
  input.spellcheck = false;
  input.maxLength = 64000;
  const code = html(parent, "div"),
    tools = html(parent, "div", "", "dw-tools");
  const result = html(parent, "div");
  let pending: AbortController | undefined;
  function show() {
    const pre = sqlCodeView<HTMLElement>(
      (tag, attrs, ...parts) => {
        const el = parent.ownerDocument.createElement(tag);
        el.className = String(attrs.class ?? "");
        el.append(
          ...parts.filter(
            (p): p is string | HTMLElement => typeof p === "string" || !!p,
          ),
        );
        return el;
      },
      input.value.slice(0, 64000),
    );
    code.replaceChildren(pre);
    result.replaceChildren();
  }
  const run = action(tools, "运行查询", async () => {
    if (!o.query || !input.value.trim() || pending) return;
    const current = (pending = new AbortController());
    const abort = AbortSignal.any([signal, current.signal]);
    run.disabled = true;
    cancel.disabled = false;
    result.textContent = "正在执行…";
    try {
      const data = await o.query(input.value, abort);
      if (abort.aborted) return;
      result.replaceChildren();
      table(result, data);
    } catch {
      if (!abort.aborted) result.textContent = "查询失败，请检查授权和语句。";
    } finally {
      if (pending === current) reset();
    }
  });
  const cancel = action(tools, "取消", () => {
    reset();
    result.textContent = "已取消";
  });
  function reset() {
    pending?.abort();
    pending = undefined;
    run.disabled = !o.query || !input.value.trim();
    cancel.disabled = true;
  }
  input.oninput = () => {
    reset();
    show();
  };
  input.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      run.click();
    }
  };
  if (!o.query) html(tools, "span", "只读预览，未接入查询服务");
  reset();
  show();
}
function preview(
  parent: HTMLElement,
  files: NonNullable<WorkspaceOptions["files"]>,
  signal: AbortSignal,
  pdf?: PdfLoader,
) {
  const tools = html(parent, "div", "", "dw-tools"),
    area = html(parent, "div");
  let url: string | undefined, job: AbortController | undefined;
  function clear() {
    job?.abort();
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    area.replaceChildren();
  }
  signal.addEventListener("abort", clear, { once: true });
  async function open(index: number) {
    clear();
    job = new AbortController();
    const active = job.signal;
    const { name, kind, content } = files[index];
    try {
      if (content.size > 32 * 1024 * 1024) throw Error();
      area.textContent = "正在加载…";
      if (kind === "image" || kind === "pdf") {
        if (
          kind === "image"
            ? !/^image\/(png|jpeg|webp|gif)$/.test(content.type)
            : content.type !== "application/pdf"
        )
          throw Error();
        area.replaceChildren();
        url = URL.createObjectURL(content);
        if (kind === "image") {
          const img = html(area, "img");
          img.alt = name;
          img.src = url;
        } else {
          if (pdf) await renderPdf(area, content, pdf, active);
          else {
            const frame = html(area, "iframe");
            frame.title = name;
            frame.setAttribute("sandbox", "");
            frame.src = url;
          }
          if (active.aborted) return;
          const link = html(area, "a", "下载 PDF");
          link.href = url;
          link.download = name;
        }
      } else if (kind === "text") {
        const value = await content.slice(0, 200000).text();
        if (active.aborted) return;
        area.replaceChildren();
        html(area, "pre", value + (content.size > 200000 ? "\n…" : ""));
      } else {
        const data = await officePreview(content, kind, active);
        if (active.aborted) return;
        area.replaceChildren();
        if (data.cells) {
          html(area, "small", "首个工作表 · 最多 1,000 行 / 64 列 · 仅缓存值");
          const width = Math.max(1, ...data.cells.map((row) => row.length));
          table(area, {
            columns: Array.from({ length: width }, (_, i) => "列 " + (i + 1)),
            rows: data.cells.map((row) =>
              Array.from({ length: width }, (_, i) => row[i] ?? ""),
            ),
          });
        } else {
          html(area, "small", "正文预览 · 最多 20 万字");
          html(area, "pre", data.text);
        }
      }
    } catch {
      if (!active.aborted)
        area.textContent = "无法预览此格式、损坏或过大的文件。";
    }
  }
  select(
    tools,
    "选择文件",
    files.map((f) => f.name),
    open,
  );
  void open(0);
}
function review(parent: HTMLElement, o: WorkspaceOptions, signal: AbortSignal) {
  const files = o.changes!,
    notes = [...(o.comments ?? [])];
  const tools = html(parent, "div", "", "dw-tools"),
    area = html(parent, "div", "", "dw-diff");
  function render(index: number) {
    area.replaceChildren();
    const file = files[index];
    let offset = 0,
      total = 0;
    const changes = compareLines(file.before, file.after);
    if (!changes.length) html(area, "span", "没有改动");
    for (const change of changes) {
      const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
      for (const side of ["before", "after"] as const) {
        const start = change.line + (side === "after" ? offset : 0);
        for (const [i, text] of lines(change[side]).entries()) {
          if (++total > 2000) {
            html(area, "p", "仅预览前 2,000 行变更");
            return;
          }
          const row = html(
              area,
              "div",
              "",
              side === "before" ? "dw-del" : "dw-add",
            ),
            line = start + i;
          const number = action(
            row,
            (side === "before" ? "− " : "+ ") + line,
            () => {
              if (form.hidden) {
                form.hidden = false;
                input.focus();
              } else form.hidden = true;
            },
          );
          number.disabled = !o.comment;
          number.title = "添加行评论";
          const code = html(row, "code");
          for (const token of text.split(
            /(\/\/.*|#[^\n]*|'[^'\n]*'|"[^"\n]*"|\b(?:const|export|def|async|return|let|function|import|class|select|from|where|true|false|null)\b)/gi,
          ))
            html(
              code,
              "span",
              token,
              token.match(/^(\/\/|#)/)
                ? "dw-comment"
                : token.match(/^['"]/)
                  ? "dw-str"
                  : /^(const|export|def|async|return|let|function|import|class|select|from|where|true|false|null)$/i.test(
                        token,
                      )
                    ? "dw-kw"
                    : "",
            );
          const comments = html(area, "div");
          for (const note of notes)
            if (
              note.path === file.path &&
              note.side === side &&
              note.line === line
            )
              html(comments, "p", note.body);
          const form = html(area, "div", "", "dw-tools");
          form.hidden = true;
          const input = html(form, "input");
          input.placeholder = "行评论";
          input.maxLength = 2000;
          const save = action(form, "提交评论", async () => {
            const note = {
              path: file.path,
              side,
              line,
              body: input.value.trim(),
            };
            if (!o.comment || !note.body) return;
            save.disabled = true;
            try {
              await o.comment(note, signal);
              if (signal.aborted) return;
              notes.push(note);
              html(comments, "p", note.body);
              input.value = "";
              form.hidden = true;
            } catch {
              save.textContent = "提交失败，重试";
            } finally {
              save.disabled = false;
            }
          });
        }
      }
      offset += lines(change.after).length - lines(change.before).length;
    }
  }
  select(
    tools,
    "变更文件",
    files.map((f) => f.path),
    render,
  );
  render(0);
}
export function mountDataWorkspace(root: HTMLElement, o: WorkspaceOptions) {
  const controller = new AbortController();
  const design = createAgentDesign(o.design ?? "workbench");
  const data = o.data && validateDataset(o.data),
    chosen = new Map<number, string>();
  const main = root.ownerDocument.createElement("div");
  main.className = "auk-data";
  const { metrics: m, colors: c } = design;
  Object.assign(main.style, {
    fontSize: m.fontSizeBody + "px",
    lineHeight: String(m.lineHeight),
    backgroundColor: c.backgroundColor,
    color: c.textColor,
  });
  for (const [name, value] of Object.entries({
    bg: c.backgroundColor,
    accent: c.accentColor,
    border: c.borderColor,
    muted: c.mutedColor,
    surface: c.surfaceColor,
    code: m.fontSizeCode + "px",
    table: m.tableSize + "px",
    leading: m.tableLeading + "px",
    control: m.fontSizeControl + "px",
  }))
    main.style.setProperty("--dw-" + name, value);
  let kind = o.chart ?? "mixed";
  const redraw: Array<(d: Dataset) => void> = [];
  function refresh() {
    if (!data) return;
    const result = {
      ...data,
      rows: data.rows.filter((row) =>
        [...chosen].every(([i, v]) => JSON.stringify(row[i]) === v),
      ),
    };
    for (const fn of redraw) fn(result);
  }
  for (const key of design.components ?? workspaceComponents) {
    const section = html(main, "section");
    section.dataset.component = key;
    const head = html(section, "div", "", "dw-tools");
    html(head, "strong", workspaceLabels[key]);
    if (key === "chart" && data) {
      const area = html(section, "div"),
        types: ChartKind[] = ["mixed", "bar", "line", "pie"];
      const choice = select(
        head,
        "图表类型",
        ["组合图", "柱状图", "折线图", "饼图"],
        (i) => {
          kind = types[i];
          refresh();
        },
      );
      choice.selectedIndex = types.indexOf(kind);
      redraw.push((d) => {
        area.replaceChildren();
        chart(area, d, kind);
      });
    } else if (key === "table" && data) {
      const area = html(section, "div");
      redraw.push((d) => {
        area.replaceChildren();
        table(area, d);
      });
    } else if (
      key === "filters" &&
      (o.filters?.length || o.definitions?.length)
    ) {
      if (data)
        for (const index of o.filters ?? []) {
          if (
            !Number.isInteger(index) ||
            index < 0 ||
            index >= data.columns.length
          )
            throw RangeError("Invalid filter");
          const values = [
            ...new Set(data.rows.map((row) => JSON.stringify(row[index]))),
          ];
          if (values.length > 500) {
            html(
              head,
              "small",
              data.columns[index] + " 超过 500 个值，请使用表内筛选",
            );
            continue;
          }
          select(
            head,
            data.columns[index],
            [
              "全部" + data.columns[index],
              ...values.map((v) => String(JSON.parse(v))),
            ],
            (i) => {
              if (i) chosen.set(index, values[i - 1]);
              else chosen.delete(index);
              refresh();
            },
          );
        }
      for (const metric of o.definitions ?? [])
        html(section, "p", metric.name + " · " + metric.definition);
    } else if (key === "references" && o.references?.length) {
      for (const [i, source] of o.references.entries()) {
        const detail = html(section, "details");
        html(
          detail,
          "summary",
          "[" + (i + 1) + "] " + source.title + "  " + (source.location ?? ""),
        );
        html(detail, "p", source.excerpt);
        if (source.open) action(detail, "查看原文", source.open);
      }
    } else if (key === "sql" && o.sql !== undefined)
      queryPanel(section, o, controller.signal);
    else if (key === "files" && o.files?.length)
      preview(section, o.files, controller.signal, o.pdf);
    else if (key === "review" && o.changes?.length)
      review(section, o, controller.signal);
    else section.remove();
  }
  refresh();
  root.replaceChildren(main);
  return () => {
    controller.abort();
    main.remove();
  };
}
