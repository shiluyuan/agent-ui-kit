import { useEffect, useRef, useState } from "react";
import { AgentPanel } from "@shiluyuan/agent-ui-kit/react";
import {
  applySuggestion,
  buildPrompt,
  captureSelection,
  defaultInstruction,
  labels,
  sample,
} from "./copilot.js";

const template = document.documentElement.dataset.template || "chat";
const initial = template === "chat" ? "main" : "side";
const requested = new URLSearchParams(location.search).get("mode");
const defaultMode =
  requested === "main" || requested === "side" ? requested : initial;
const narrow = () => matchMedia("(max-width: 680px)").matches;
const staleMessage = "文档已更改，请重新选择文字。";

// Keep the editor local. A selection becomes part of a request only after
// “改写选区” and an explicit send. Nothing in the history authorizes a write.
export function useWorkspace() {
  const [mode, setMode] = useState(defaultMode);
  const [open, setOpen] = useState(false);
  const [collapsed, collapse] = useState(
    () => template === "copilot" && mode === "side" && narrow(),
  );
  const visible = template === "floating" ? open : !collapsed;
  const editor = useRef(null);
  const [version, setVersion] = useState(0);
  const [rewrite, setRewrite] = useState(null);
  const [previous, remember] = useState(null);
  const stale = Boolean(rewrite && rewrite.selection.version !== version);
  const preview = rewrite?.replacement !== undefined;

  function switchMode(next) {
    setMode(next);
    history.replaceState(null, "", next === initial ? "/" : "/?mode=" + next);
  }

  function changed() {
    setVersion((v) => v + 1);
    remember(null);
  }

  function replace({ text, start, end }) {
    const field = editor.current;
    field.value = text;
    field.setSelectionRange(start, end);
    changed();
    setRewrite(null);
    if (mode === "main") switchMode("side");
    if (narrow()) collapse(true);
    requestAnimationFrame(() => field.focus());
  }

  function apply() {
    const text = editor.current.value;
    const { selection, replacement } = rewrite;
    const next = applySuggestion(text, version, selection, replacement);
    if (!next) return;
    replace(next);
    remember({
      text,
      start: selection.start,
      end: selection.end,
      expected: next.text,
      version: version + 1,
    });
  }
  function undo() {
    if (
      previous &&
      previous.version === version &&
      previous.expected === editor.current.value
    )
      replace(previous);
  }
  return {
    mode,
    switchMode,
    open,
    setOpen,
    visible,
    collapsed,
    collapse,
    editor,
    changed,
    version,
    rewrite,
    setRewrite,
    preview,
    stale,
    apply,
    undo,
    canUndo: Boolean(previous),
  };
}

export function Attachment({ work, busy, overLimit }) {
  const { rewrite, setRewrite, stale, preview } = work;
  if (!rewrite || preview) return null;
  return (
    <div className="selection-card">
      <span title={rewrite.selection.original}>
        {stale
          ? staleMessage
          : overLimit
            ? "超过消息长度上限。请缩短选区或草稿。"
            : "改写选区 · " + rewrite.selection.original}
      </span>
      <button type="button" disabled={busy} onClick={() => setRewrite(null)}>
        取消改写
      </button>
    </div>
  );
}

export function Suggestion({ work, busy, echo }) {
  const { rewrite, setRewrite, stale, preview, apply } = work;
  if (!preview) return null;
  const { selection, replacement } = rewrite;
  const unchanged = replacement === selection.original;
  return (
    <section className="suggestion" aria-label="修改预览">
      <strong>修改预览</strong>
      <p>{selection.original}</p>
      <textarea
        aria-label="建议内容"
        rows={4}
        value={replacement}
        onChange={(e) =>
          setRewrite({ ...rewrite, replacement: e.target.value })
        }
      />
      <small role="status">
        {stale
          ? staleMessage
          : echo
            ? "本地回显不会改写文字。请编辑上方内容后应用。"
            : unchanged
              ? "建议与原文相同。"
              : "确认后只替换选中的文字。"}
      </small>
      <div className="suggestion-tools">
        <button disabled={busy} onClick={() => setRewrite(null)}>
          放弃
        </button>
        <button
          disabled={busy || stale || unchanged || !replacement.trim()}
          onClick={apply}
        >
          应用修改
        </button>
      </div>
    </section>
  );
}

function DocumentEditor({ work, busy, draft, onQuote, onRewrite }) {
  const { editor, changed, version, rewrite, undo, canUndo } = work;
  const [selection, select] = useState(null);
  // Native selection also covers host editors which set a range from code.
  useEffect(() => {
    const field = editor.current;
    function update() {
      select(
        captureSelection(
          field.value,
          field.selectionStart,
          field.selectionEnd,
          version,
        ),
      );
    }
    update();
    field.addEventListener("select", update);
    field.addEventListener("selectionchange", update);
    return () => {
      field.removeEventListener("select", update);
      field.removeEventListener("selectionchange", update);
    };
  }, [editor, version]);
  const selected = selection?.original.trim() || "";
  const next =
    (draft ? draft + "\n\n" : "") +
    selected
      .split("\n")
      .map((line) => "> " + line)
      .join("\n") +
    "\n\n";
  const overLimit = selected && next.length > 4000;
  const copilot = template === "copilot";
  const instruction = draft.trim() || defaultInstruction;
  const tooLong =
    copilot && selection && buildPrompt(selection, instruction).length > 4000;
  const disabled =
    busy || !selected || selection.version !== version || !!rewrite;

  function attachRange(rewriteSelection) {
    const field = editor.current;
    if (
      disabled ||
      field.selectionStart !== selection.start ||
      field.selectionEnd !== selection.end ||
      field.value.slice(selection.start, selection.end) !== selection.original
    )
      return;
    if (rewriteSelection) onRewrite(selection, instruction);
    else onQuote(next);
  }
  return (
    <section aria-label="文档编辑器" className="document">
      <div className="document-tools">
        <strong>试点回访记录</strong>
        <div className="document-actions">
          {copilot && (
            <>
              <button
                type="button"
                disabled={!canUndo || busy || !!rewrite}
                onClick={undo}
              >
                撤销修改
              </button>
              <button
                type="button"
                disabled={disabled || tooLong}
                onClick={() => attachRange(true)}
              >
                改写选区
              </button>
            </>
          )}
          <button
            type="button"
            disabled={disabled || overLimit}
            onClick={() => attachRange(false)}
          >
            引用选区
          </button>
        </div>
      </div>
      <textarea
        ref={editor}
        defaultValue={sample}
        aria-label="文档正文"
        onChange={changed}
        spellCheck={false}
      />
      <small role="status">
        {overLimit || tooLong
          ? "超过消息长度上限。请缩短选区或草稿。"
          : selected
            ? "已选 " +
              selected.length +
              " 字符，" +
              (copilot ? "确认发送后才会传入选区。" : "引用后可在草稿中编辑。")
            : (copilot ? "选中文字即可改写或引用。" : "选中文字即可引用。") +
              "文档修改仅保留到刷新前。"}
      </small>
    </section>
  );
}

function Floating({ open, setOpen, input, isComposing, children }) {
  const launcher = useRef(null);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus());
  }
  function show() {
    setOpen(true);
    requestAnimationFrame(() => input.current?.focus());
  }
  const [anchor, move] = useState("right");
  const right = anchor === "right";
  return (
    <div className="floating-dock" data-anchor={anchor}>
      <button
        className="floating-launch"
        hidden={open}
        ref={launcher}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="assistant"
        onClick={show}
      >
        打开助手
      </button>
      <section
        className="floating-panel"
        id="assistant"
        role="dialog"
        aria-label="文档助手"
        hidden={!open}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !isComposing() &&
            !event.nativeEvent.isComposing &&
            event.nativeEvent.keyCode !== 229 &&
            !event.defaultPrevented
          ) {
            event.preventDefault();
            close();
          }
        }}
      >
        <div className="floating-tools">
          <strong>文档助手</strong>
          <button onClick={() => move(right ? "left" : "right")}>
            {right ? "移至左侧" : "移至右侧"}
          </button>
          <button onClick={close}>关闭助手</button>
        </div>
        <AgentPanel mode="main">{children}</AgentPanel>
      </section>
    </div>
  );
}

export function Workspace({
  children,
  work,
  busy,
  draft,
  setDraft,
  input,
  isComposing,
}) {
  const { mode, switchMode, open, setOpen, collapsed, collapse, setRewrite } =
    work;
  const [width, resize] = useState(410);
  function quote(next) {
    if (isComposing()) return;
    setDraft(next);
    collapse(false);
    if (template === "floating") setOpen(true);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }

  // Keep both surfaces mounted across layout changes and slow responses.
  return (
    <div
      className="workspace"
      data-template={template}
      data-open={open}
      data-mode={template === "floating" ? "floating" : mode}
      data-collapsed={collapsed}
    >
      <DocumentEditor
        work={work}
        busy={busy}
        draft={draft}
        onQuote={quote}
        onRewrite={(selection, instruction) => {
          if (isComposing()) return;
          setRewrite({ selection });
          quote(draft.trim() ? draft : instruction);
        }}
      />
      {template === "floating" ? (
        <Floating
          isComposing={isComposing}
          open={open}
          setOpen={setOpen}
          input={input}
        >
          {children}
        </Floating>
      ) : (
        <AgentPanel
          mode={mode}
          onModeChange={switchMode}
          collapsed={collapsed}
          onCollapsedChange={collapse}
          sideWidth={width}
          minSideWidth={310}
          maxSideWidth={680}
          onSideWidthChange={resize}
          title={mode === "main" ? "主对话" : "文档助手"}
          labels={labels}
        >
          {children}
        </AgentPanel>
      )}
    </div>
  );
}
