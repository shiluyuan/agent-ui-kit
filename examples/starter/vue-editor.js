import { computed, h, nextTick, ref, shallowRef } from "vue";
import { AgentPanel } from "@shiluyuan/agent-ui-kit/vue";
import {
  applySuggestion,
  buildPrompt,
  canApply,
  captureSelection,
  defaultInstruction,
  labels,
  proposalText,
  sample,
} from "./copilot.js";

const stale = "文档已更改，请重新选择文字。";
const tooLong = "超过消息长度上限。请缩短选区或草稿。";
const mobile = matchMedia("(max-width: 680px)");

// Both the document and the conversation stay mounted across layout changes.
// Document text only crosses the host boundary via an explicit draft action.
export function useEditor({ area, draft, locked, echo }) {
  const template = document.documentElement.dataset.template || "chat";
  const copilot = template === "copilot";
  const floating = template === "floating";
  const defaultMode = template === "sidebar" || copilot ? "side" : "main";
  const requested = new URLSearchParams(location.search).get("mode");
  const mode = ref(
    requested === "main" || requested === "side" ? requested : defaultMode,
  );
  const collapsed = ref(copilot && mode.value === "side" && mobile.matches);
  const width = ref(410);
  const open = ref(false);
  const anchor = ref("right");
  const launcher = ref();
  const visible = computed(() => (floating ? open.value : !collapsed.value));

  const editor = ref();

  const version = ref(0);
  const selected = shallowRef();
  const target = shallowRef();
  const review = shallowRef();
  const replacement = ref("");
  const undo = shallowRef();

  function select() {
    const { value, selectionStart, selectionEnd } = editor.value;
    selected.value = captureSelection(
      value,
      selectionStart,
      selectionEnd,
      version.value,
    );
  }
  function edited() {
    version.value++;
    undo.value = null;
    select();
  }
  function switchMode(next) {
    mode.value = next;
    history.replaceState(
      null,
      "",
      next === defaultMode ? "/" : "/?mode=" + next,
    );
  }
  function focusDraft() {
    if (floating) open.value = true;
    collapsed.value = false;
    nextTick(() => {
      const input = area.value;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }
  function close() {
    open.value = false;
    nextTick(() => launcher.value.focus());
  }

  const quoted = computed(() => {
    if (!selected.value) return "";
    const prefix = draft.text.value ? draft.text.value + "\n\n" : "";
    return (
      prefix +
      selected.value.original
        .trim()
        .split("\n")
        .map((line) => "> " + line)
        .join("\n") +
      "\n\n"
    );
  });
  const instruction = () => draft.text.value.trim() || defaultInstruction;
  const overQuote = computed(() => quoted.value.length > 4000);
  const overRewrite = computed(
    () =>
      selected.value &&
      buildPrompt(selected.value, instruction()).length > 4000,
  );
  const unavailable = computed(
    () => locked.value || !selected.value || !!review.value || !!target.value,
  );
  function useSelection(rewrite) {
    select();
    if (unavailable.value || (rewrite ? overRewrite.value : overQuote.value))
      return;
    if (rewrite) {
      target.value = selected.value;
      if (!draft.text.value.trim()) draft.update(defaultInstruction);
    } else draft.update(quoted.value);
    focusDraft();
  }
  const prompt = computed(() =>
    target.value
      ? buildPrompt(target.value, draft.text.value)
      : draft.text.value.trim(),
  );
  const request = computed(() => {
    if (!draft.text.value.trim() || prompt.value.length > 4000 || review.value)
      return "";
    if (target.value && target.value.version !== version.value) return "";
    return prompt.value;
  });
  function reset() {
    target.value = review.value = null;
    replacement.value = "";
  }
  function preview(selection, answer) {
    if (target.value !== selection) return;
    target.value = null;
    review.value = selection;
    // Echo is a transport test. Never use its echoed instruction as a change.
    replacement.value = echo.value ? selection.original : proposalText(answer);
  }
  function replaceDocument(change) {
    editor.value.value = change.text;
    version.value++;
    selected.value = null;
    if (mode.value === "main") switchMode("side");
    if (mobile.matches) collapsed.value = true;
    nextTick(() => {
      editor.value.focus();
      editor.value.setSelectionRange(change.start, change.end);
    });
  }
  function apply() {
    if (locked.value) return;
    const change = applySuggestion(
      editor.value.value,
      version.value,
      review.value,
      replacement.value,
    );
    if (!change) return;
    const { start, end } = review.value;
    undo.value = {
      text: editor.value.value,
      expected: change.text,
      start,
      end,
      version: version.value + 1,
    };
    reset();
    replaceDocument(change);
  }
  function revert() {
    if (
      locked.value ||
      undo.value?.version !== version.value ||
      undo.value.expected !== editor.value.value ||
      review.value ||
      target.value
    )
      return;
    replaceDocument(undo.value);
    undo.value = null;
  }
  function selectionCard() {
    if (!target.value) return null;
    const { version: selectedVersion, original } = target.value;
    const summary =
      selectedVersion !== version.value
        ? stale
        : prompt.value.length > 4000
          ? tooLong
          : "改写选区 · " + original;
    return h("div", { class: "selection-card" }, [
      h("span", { title: original }, summary),
      h(
        "button",
        { type: "button", disabled: locked.value, onClick: reset },
        "取消改写",
      ),
    ]);
  }
  function suggestion() {
    if (!review.value) return null;
    const valid = canApply(
      editor.value.value,
      version.value,
      review.value,
      replacement.value,
    );
    const status =
      review.value.version !== version.value
        ? stale
        : valid
          ? "确认后仅替换原选区。"
          : echo.value
            ? "本地回显不会改写，请编辑建议内容后应用。"
            : "请提供不同于原文的建议内容。";
    return h("section", { class: "suggestion", "aria-label": "修改预览" }, [
      h("strong", "修改预览"),
      h("p", review.value.original),
      h("textarea", {
        rows: 4,
        "aria-label": "建议内容",
        value: replacement.value,
        onInput: (event) => {
          replacement.value = event.currentTarget.value;
        },
      }),
      h("small", { role: "status" }, status),
      h("div", { class: "suggestion-tools" }, [
        h("button", { disabled: locked.value, onClick: reset }, "放弃"),
        h(
          "button",
          {
            class: "auk-primary",
            disabled: locked.value || !valid,
            onClick: apply,
          },
          "应用修改",
        ),
      ]),
    ]);
  }
  function documentEditor() {
    const status =
      overQuote.value || (copilot && overRewrite.value)
        ? tooLong
        : selected.value
          ? "已选 " +
            selected.value.original.length +
            " 字符，引用后可在草稿中编辑。"
          : "选中文字即可" +
            (copilot ? "改写或" : "") +
            "引用。文档修改仅保留到刷新前。";
    return h("section", { class: "document", "aria-label": "文档编辑器" }, [
      h("div", { class: "document-tools" }, [
        h("strong", "试点回访记录"),
        h("div", { class: "document-actions" }, [
          copilot &&
            h(
              "button",
              {
                disabled:
                  locked.value ||
                  !undo.value ||
                  !!review.value ||
                  !!target.value,
                onClick: revert,
              },
              "撤销修改",
            ),
          copilot &&
            h(
              "button",
              {
                disabled: unavailable.value || overRewrite.value,
                onClick: () => useSelection(true),
              },
              "改写选区",
            ),
          h(
            "button",
            {
              disabled: unavailable.value || overQuote.value,
              onClick: () => useSelection(false),
            },
            "引用选区",
          ),
        ]),
      ]),
      h("textarea", {
        ref: editor,
        defaultValue: sample,
        "aria-label": "文档正文",
        spellcheck: false,
        onInput: edited,
        onSelect: select,
        onSelectionchange: select,
      }),
      h("small", { role: "status" }, status),
    ]);
  }

  function workspace(content) {
    if (floating) {
      const left = anchor.value === "left";
      return h(
        "div",
        {
          class: "workspace",
          "data-template": template,
          "data-mode": "floating",
          "data-open": open.value,
        },
        [
          documentEditor(),
          h("div", { class: "floating-dock", "data-anchor": anchor.value }, [
            h(
              "button",
              {
                class: "floating-launch",
                ref: launcher,
                hidden: open.value,
                "aria-haspopup": "dialog",
                "aria-controls": "assistant",
                "aria-expanded": open.value,
                onClick: focusDraft,
              },
              "打开助手",
            ),
            h(
              "section",
              {
                class: "floating-panel",
                id: "assistant",
                hidden: !open.value,
                role: "dialog",
                "aria-label": "文档助手",
                onKeydown(event) {
                  if (
                    event.key === "Escape" &&
                    !event.defaultPrevented &&
                    !event.isComposing &&
                    !draft.composing.value &&
                    event.keyCode !== 229
                  ) {
                    event.preventDefault();
                    close();
                  }
                },
              },
              [
                h("div", { class: "floating-tools" }, [
                  h("strong", "文档助手"),
                  h(
                    "button",
                    {
                      onClick: () => {
                        anchor.value = left ? "right" : "left";
                      },
                    },
                    left ? "移至右侧" : "移至左侧",
                  ),
                  h("button", { onClick: close }, "关闭助手"),
                ]),
                h(AgentPanel, { mode: "main" }, content),
              ],
            ),
          ]),
        ],
      );
    }
    return h(
      "div",
      {
        class: "workspace",
        "data-template": template,
        "data-mode": mode.value,
        "data-collapsed": collapsed.value,
      },
      [
        documentEditor(),
        h(
          AgentPanel,
          {
            mode: mode.value,
            onModeChange: switchMode,
            collapsed: collapsed.value,
            onCollapsedChange: (value) => {
              collapsed.value = value;
            },
            sideWidth: width.value,
            minSideWidth: 310,
            maxSideWidth: 680,
            onSideWidthChange: (value) => {
              width.value = value;
            },
            labels,
            title: mode.value === "main" ? "主对话" : "文档助手",
          },
          content,
        ),
      ],
    );
  }
  return {
    mode,
    target,
    review,
    request,
    visible,
    preview,
    reset,
    selectionCard,
    suggestion,
    workspace,
  };
}
