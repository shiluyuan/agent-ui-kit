import {
  artifactTextLimit,
  checkTextHistory,
  type RevisionResult,
  type TextRevision,
  type TextChangeRequest,
} from "../core/text-artifact.js";

export interface ArtifactEditorOptions {
  title: string;
  history: readonly TextRevision[];
  save: (
    change: TextChangeRequest,
    signal: AbortSignal,
  ) => Promise<RevisionResult>;
  onEditing?: (editing: boolean) => void;
}

/** Isolated plain text editor. Retains drafts through write errors and conflicts. */
export function mountArtifactEditor(
  root: HTMLElement,
  options: ArtifactEditorOptions,
) {
  let history = checkTextHistory(options.history);
  const controller = new AbortController();
  const create = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
    const node = root.ownerDocument.createElement(tag);
    node.textContent = text;
    return node;
  };
  const button = (label: string, fn: () => void) => {
    const b = create("button", label);
    b.type = "button";
    b.onclick = fn;
    return b;
  };
  const wrap = create("section"),
    bar = create("div"),
    title = create("strong", options.title);
  wrap.className = "auk-editor";
  bar.className = "auk-editor-bar";
  const versions = create("select"),
    read = create("div"),
    draft = create("textarea"),
    notice = create("div"),
    remote = create("div");
  read.className = "auk-editor-text";
  remote.className = "auk-editor-remote";
  notice.setAttribute("role", "status");
  versions.setAttribute("aria-label", "查看版本");
  draft.setAttribute("aria-label", "编辑正文");
  draft.maxLength = artifactTextLimit;
  draft.rows = 3;
  let editing = false,
    pending = false,
    conflict = false;
  const current = () => history.at(-1)!;
  const selected = () => history[Number(versions.value) - 1];
  const edit = button("编辑", () => begin(current().text));
  const restore = button(
    "恢复为新版本",
    () =>
      void submit({
        baseVersion: current().version,
        restore: selected().version,
      }),
  );
  const save = button(
    "保存新版本",
    () => void submit({ baseVersion: current().version, text: draft.value }),
  );
  const cancel = button("取消编辑", () => reset());
  const review = button("以新版为基准继续编辑", () => {
    conflict = false;
    render();
    notice.textContent = "请将需要保留的新版内容合入草稿，再保存。";
    draft.focus();
  });
  const replaceBar = create("div"),
    replacement = create("input");
  replacement.placeholder = "输入替换文字";
  replacement.setAttribute("aria-label", "替换选区");
  replacement.maxLength = artifactTextLimit;
  replaceBar.className = "auk-editor-replace";
  const replace = button("替换选区", () => {
    const start = draft.selectionStart,
      end = draft.selectionEnd;
    if (start === end) {
      notice.textContent = "请先选中一段正文。";
      draft.focus();
      return;
    }
    if (
      draft.value.length - end + start + replacement.value.length >
      artifactTextLimit
    ) {
      notice.textContent = "内容超出长度限制。";
      return;
    }
    draft.setRangeText(replacement.value, start, end, "select");
    replacement.value = "";
    draft.focus();
    notice.textContent = "";
    render();
  });
  replaceBar.append(replacement, replace);
  bar.append(title, versions, edit, restore, cancel, save);
  const diff = create("details"),
    diffBody = create("div");
  diff.className = "auk-diff";
  diff.append(create("summary", "对比最新版"), diffBody);
  wrap.append(bar, read, diff, remote, draft, replaceBar, notice, review);
  function fill() {
    versions.replaceChildren(
      ...[...history].reverse().map((v) => {
        const o = create(
          "option",
          "v" +
            v.version +
            (v.version === current().version
              ? " · 最新"
              : v.restoredFrom
                ? " · 恢复自 v" + v.restoredFrom
                : ""),
        );
        o.value = String(v.version);
        return o;
      }),
    );
    versions.value = String(current().version);
  }
  function render() {
    const latest = selected() === current();
    diff.hidden = latest || editing;
    if (!diff.hidden) {
      const before = Array.from(selected().text),
        after = Array.from(current().text);
      let a = 0,
        b = 0;
      while (
        a < Math.min(before.length, after.length) &&
        before[a] === after[a]
      )
        a++;
      while (
        b < Math.min(before.length, after.length) - a &&
        before[before.length - 1 - b] === after[after.length - 1 - b]
      )
        b++;
      const left = create("p"),
        right = create("p");
      left.append(
        "v" + selected().version + "　",
        before.slice(0, a).join(""),
        create("del", before.slice(a, before.length - b).join("")),
        before.slice(before.length - b).join(""),
      );
      right.append(
        "v" + current().version + "　",
        after.slice(0, a).join(""),
        create("ins", after.slice(a, after.length - b).join("")),
        after.slice(after.length - b).join(""),
      );
      diffBody.replaceChildren(left, right);
    }
    read.hidden = editing;
    read.textContent = selected().text;
    edit.hidden = editing || !latest;
    restore.hidden = editing || latest;
    restore.disabled = pending || selected().text === current().text;
    versions.disabled = editing || pending;
    save.hidden = cancel.hidden = draft.hidden = replaceBar.hidden = !editing;
    draft.readOnly =
      cancel.disabled =
      replace.disabled =
      replacement.disabled =
        pending;
    save.disabled =
      pending ||
      conflict ||
      !draft.value.trim() ||
      draft.value === current().text;
    review.hidden = !conflict;
    remote.hidden = !editing || !remote.textContent;
  }
  function begin(text: string) {
    draft.value = text;
    editing = true;
    options.onEditing?.(true);
    notice.textContent = "";
    render();
    draft.focus();
  }
  function reset(message = "") {
    fill();
    editing = conflict = false;
    remote.textContent = draft.value = replacement.value = "";
    notice.textContent = message;
    render();
    if (!pending) options.onEditing?.(false);
  }
  async function submit(change: TextChangeRequest) {
    if (pending || conflict || controller.signal.aborted) return;
    pending = true;
    options.onEditing?.(true);
    render();
    notice.textContent = "正在保存…";
    try {
      const result = await options.save(change, controller.signal);
      if (controller.signal.aborted) return;
      const next = checkTextHistory(result.history);
      if (
        next.length < history.length ||
        history.some(
          (v, i) =>
            v.text !== next[i].text || v.restoredFrom !== next[i].restoredFrom,
        )
      )
        throw Error("History mismatch");
      const intended = change.text ?? history[change.restore! - 1].text;
      if (result.status === "conflict") {
        history = next;
        fill();
        if (editing) {
          conflict = true;
          remote.textContent =
            "最新 v" + current().version + "\n" + current().text;
          notice.textContent = "别处已更新，草稿已保留。核对后再保存。";
        } else reset("别处已更新，请重新选择要恢复的版本。");
      } else {
        if (
          (result.status !== "saved" && result.status !== "unchanged") ||
          next.at(-1)?.text !== intended ||
          next.length !== history.length + (result.status === "saved" ? 1 : 0)
        )
          throw Error("Missing receipt");
        history = next;
        reset(
          result.status === "saved"
            ? "已保存 v" + current().version
            : "内容未变化",
        );
      }
    } catch {
      if (!controller.signal.aborted)
        notice.textContent = "保存失败，请核对后重试。";
    } finally {
      pending = false;
      if (!controller.signal.aborted) {
        render();
        options.onEditing?.(editing);
      }
    }
  }
  versions.onchange = () => {
    notice.textContent = "";
    render();
  };
  draft.oninput = render;
  fill();
  render();
  root.replaceChildren(wrap);
  return () => {
    if (controller.signal.aborted) return;
    controller.abort();
    wrap.remove();
    if (editing || pending) options.onEditing?.(false);
  };
}
