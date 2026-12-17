import { useEffect, useRef, useState } from "react";
import { AgentPanel } from "@shiluyuan/agent-ui-kit/react";

const labels = {
  main: "切换到主对话",
  side: "移至侧栏",
  collapse: "收起对话",
  expand: "展开对话",
  resize: "侧栏宽度",
};

const sample = `本周进展

设计、运营和研发一起试用了交接助手。大家最常问的问题是「我离开以后，哪些事需要我决定？」

使用反馈

设计希望引用评审意见时保留原文。运营需要快速找到没跟进的反馈。研发希望在编辑文档时能同时查看对话。

下周安排

周三前整理三条典型反馈，周四复核改动。周五邀请试用同事回访，记录仍需要手动操作的步骤。`;

// Replace this single component with your editor. A selection is copied only
// into the draft, and only after the user explicitly requests it.
function DocumentEditor({ disabled, draft, onQuote }) {
  const editor = useRef(null);
  const [selected, select] = useState("");
  function update() {
    const field = editor.current;
    select(field.value.slice(field.selectionStart, field.selectionEnd).trim());
  }
  // Native selection also covers host editors which set a range from code.
  useEffect(() => {
    const field = editor.current;
    field.addEventListener("select", update);
    return () => field.removeEventListener("select", update);
  }, []);
  const next =
    (draft ? draft + "\n\n" : "") +
    selected
      .split("\n")
      .map((line) => "> " + line)
      .join("\n") +
    "\n\n";
  const overLimit = selected && next.length > 4000;
  return (
    <section aria-label="文档编辑器" className="document">
      <div className="document-tools">
        <strong>试点回访记录</strong>
        <button
          type="button"
          disabled={!selected || disabled || overLimit}
          onClick={() => onQuote(next)}
        >
          引用选区
        </button>
      </div>
      <textarea
        ref={editor}
        defaultValue={sample}
        aria-label="文档正文"
        onChange={update}
        onSelect={update}
        spellCheck={false}
      />
      <small role="status">
        {overLimit
          ? "超过消息长度上限。请缩短选区或草稿。"
          : selected
            ? "已选 " + selected.length + " 字符，引用后可在草稿中编辑。"
            : "选中文字即可引用。文档修改仅保留到刷新前。"}
      </small>
    </section>
  );
}

export function Workspace({ children, busy, draft, setDraft, input }) {
  const [mode, setMode] = useState(() =>
    new URLSearchParams(location.search).get("mode") === "side"
      ? "side"
      : "main",
  );
  const [collapsed, collapse] = useState(false);
  const [width, resize] = useState(410);

  function switchMode(next) {
    setMode(next);
    history.replaceState(null, "", next === "side" ? "/?mode=side" : "/");
  }
  function quote(next) {
    setDraft(next);
    collapse(false);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }

  // Keep the panel and editor mounted. Switching layouts must not reconnect
  // the event stream, submit a second request or discard either draft.
  return (
    <div className="workspace" data-mode={mode} data-collapsed={collapsed}>
      <DocumentEditor disabled={busy} draft={draft} onQuote={quote} />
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
    </div>
  );
}
