import { workspaceComponents, type AgentDesign, type WorkspaceComponent } from "../agent-design.js";
import { reviseTextArtifact, type TextRevision } from "../text-artifact.js";
import { mountArtifactEditor } from "../../dom/artifact-editor.js";
import {
  mountDataWorkspace,
  workspaceLabels,
  type WorkspaceOptions,
  type Dataset,
  type LineNote,
} from "../../workspace/index.js";
import { action, html, validateDataset } from "../../workspace/data.js";
import type { ResultPreview, FileRevision } from "./window.js";

export type ResultIdentity = Readonly<FileRevision & { runId: string }>;
/** Only the host can install actions. It must reauthorize the principal, file and action. */
export interface ResultActions {
  query?: (file: ResultIdentity, sql: string, signal: AbortSignal) => Promise<Dataset>;
  comment?: (file: ResultIdentity, note: LineNote, signal: AbortSignal) => Promise<void>;
}

function csv(text: string): Dataset {
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else if (c === undefined) throw SyntaxError();
      else value += c;
    } else if (c === "," || c === "\r" || c === "\n" || c === undefined) {
      if (c === undefined && !row.length && !value && !closed) break;
      row.push(value);
      value = "";
      closed = false;
      if (c !== ",") {
        rows.push(row);
        row = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (closed) throw SyntaxError();
    else if (c === '"') {
      if (value.length) throw SyntaxError();
      quoted = true;
    } else value += c;
  }
  const columns = rows.shift() ?? [];
  return validateDataset({
    columns,
    rows: rows.map((r) =>
      r.map((v, i) =>
        i > 0 &&
        /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(v) &&
        String(Number(v)) === v &&
        Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER
          ? Number(v)
          : v,
      ),
    ),
  });
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Interpret only complete, authorized text previews. No HTML, remote resources,
 * action descriptors, or executable configuration can come from the file. */
export function resultWorkspaceOptions(
  preview: ResultPreview,
  design: AgentDesign,
  actions?: ResultActions,
): WorkspaceOptions {
  const { text, name = "", mediaType = "", runId, file, compareFrom } = preview;
  const o: WorkspaceOptions = { design };
  if (preview.truncated || typeof text !== "string" || text.length > 16384) return o;
  const type = mediaType.split(";")[0].trim().toLowerCase();
  const changes: Array<{ path: string; before: string; after: string }> = [];
  if (compareFrom && compareFrom.text.length <= 16384 && compareFrom.version !== file.version) {
    changes.push({
      path: (name || file.resourceId) + " · v" + compareFrom.version + " → v" + file.version,
      before: compareFrom.text,
      after: text,
    });
  }
  const source = text.replace(/^\uFEFF/, "");
  if (type === "text/csv" || /\.csv$/i.test(name)) {
    try {
      o.data = csv(source);
    } catch {
      /* malformed content stays plain text */
    }
  } else if (type === "application/sql" || type === "text/sql" || /\.sql$/i.test(name)) {
    o.sql = source;
  } else if (source.trimStart().startsWith("{")) {
    let value: Record<string, unknown> = {};
    try {
      value = record(JSON.parse(source));
    } catch {
      /* malformed content stays plain text */
    }
    if (typeof value.sql === "string") o.sql = value.sql;
    const data = record(value.data ?? value);
    if (Array.isArray(data.columns) && Array.isArray(data.rows)) {
      try {
        o.data = validateDataset({ columns: data.columns, rows: data.rows });
      } catch {
        /* ignore invalid matrices */
      }
    }
    if (design.behavior.showEvidence && Array.isArray(value.references)) {
      o.references = value.references
        .map(record)
        .flatMap(({ title, excerpt, location }) =>
          typeof title === "string" && typeof excerpt === "string"
            ? [{ title, excerpt, ...(typeof location === "string" ? { location } : {}) }]
            : [],
        );
    }
    if (Array.isArray(value.changes)) {
      for (const { path, before, after } of value.changes.map(record)) {
        if (typeof path === "string" && typeof before === "string" && typeof after === "string")
          changes.push({ path, before, after });
      }
    }
  }
  if (changes.length) o.changes = changes;
  if (o.data) o.filters = [0];
  const id = Object.freeze({ runId, resourceId: file.resourceId, version: file.version });
  const query = actions?.query,
    comment = actions?.comment;
  if (query && o.sql !== undefined) o.query = (sql, signal) => query(id, sql, signal);
  if (comment && changes.length) o.comment = (note, signal) => comment(id, note, signal);
  return o;
}

/** One mount per file version. Changing theme or visible panels preserves the local editor. */
export function mountTurnResult(
  root: HTMLElement,
  preview: ResultPreview,
  actions?: ResultActions,
) {
  const shell = html(root, "div", "", "auk-cws-panes");
  const bar = html(shell, "div", "", "auk-cws-row");
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "切换结果视图");
  const text = preview.text ?? "";
  const raw = html(shell, "pre", text);
  const empty = html(shell, "small", "当前没有适合此文件的视图，请启用文件预览。");
  const data = html(shell, "div");
  const editor = html(shell, "div");
  const plain = text.replace(/\r\n?/g, "\n");
  const editable =
    !preview.truncated && !!plain.trim() && !plain.includes("\0") && plain.length <= 16384;
  let disposeData: (() => void) | undefined, disposeEditor: (() => void) | undefined;
  let active = "";
  function mountEditor() {
    html(editor, "small", "本地副本仅在本次预览期间保留。保存版本不会改动源文件。");
    const box = html(editor, "div");
    let history: readonly TextRevision[] = [{ version: 1, text: plain }];
    disposeEditor = mountArtifactEditor(box, {
      title: "本地副本",
      history,
      save: async (change) => {
        const result = reviseTextArtifact(history, change);
        history = result.history;
        return result;
      },
    });
    action(editor, "下载已保存副本", () => {
      const url = URL.createObjectURL(
        new Blob([history.at(-1)!.text], { type: "text/plain;charset=utf-8" }),
      );
      const link = root.ownerDocument.createElement("a");
      link.href = url;
      link.download = "draft-v" + history.length + ".txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  function update(design: AgentDesign) {
    disposeData?.();
    disposeData = mountDataWorkspace(data, resultWorkspaceOptions(preview, design, actions));
    bar.replaceChildren();
    const panes = new Map<string, { el: HTMLElement; button: HTMLButtonElement }>();
    function select(key: string) {
      active = key;
      if (key === "edit" && !disposeEditor) mountEditor();
      for (const [name, { el, button }] of panes) {
        el.hidden = key !== name;
        button.setAttribute("aria-pressed", String(key === name));
      }
      data.hidden = key === "raw" || key === "edit";
    }
    function pane(key: string, label: string, el: HTMLElement) {
      panes.set(key, { el, button: action(bar, label, () => select(key)) });
    }
    const files = (design.components ?? workspaceComponents).includes("files");
    raw.hidden = !files;
    if (files) pane("raw", "原文", raw);
    for (const el of data.querySelectorAll<HTMLElement>("[data-component]")) {
      const key = el.dataset.component as WorkspaceComponent;
      pane(key, workspaceLabels[key], el);
    }
    editor.hidden = true;
    if (editable && files) pane("edit", "编辑副本", editor);
    bar.hidden = panes.size < 2;
    empty.hidden = panes.size > 0;
    select(
      panes.has(active)
        ? active
        : preview.compareFrom && panes.has("review")
          ? "review"
          : (panes.keys().next().value ?? ""),
    );
  }
  return {
    update,
    dispose() {
      disposeData?.();
      disposeEditor?.();
      shell.remove();
    },
  };
}
