import { computed, defineComponent, h, ref, type DefineComponent, type PropType } from "vue";
import {
  diffSummary,
  mergeCodingSurfaceLabels,
  type BrowserTab,
  type CodingSurfaceLabels,
  type DiffFile,
  type TerminalSession,
  type WorktreeItem,
} from "../core/coding-surface.js";

const labelsProp = Object as PropType<CodingSurfaceLabels>;
type WorktreePanelProps = { worktrees: readonly WorktreeItem[]; selectedId?: string; labels?: CodingSurfaceLabels };
type TerminalPanelProps = { session: TerminalSession; labels?: CodingSurfaceLabels };
type BrowserPanelProps = { tab: BrowserTab; labels?: CodingSurfaceLabels };
type DiffReviewPanelProps = { files: readonly DiffFile[]; selectedFileId?: string; labels?: CodingSurfaceLabels };

export const WorktreePanel: DefineComponent<WorktreePanelProps> = defineComponent({
  name: "AgentWorktreePanel",
  props: {
    worktrees: { type: Array as PropType<readonly WorktreeItem[]>, required: true },
    selectedId: String,
    labels: labelsProp,
  },
  emits: ["select", "open-terminal", "review"],
  setup(props, { emit }) {
    return () => {
      const labels = mergeCodingSurfaceLabels(props.labels);
      const items = props.worktrees.map((worktree) => h("li", {
        key: worktree.id,
        "data-status": worktree.status,
        "data-selected": worktree.id === props.selectedId || undefined,
      }, [
        h("button", {
          type: "button",
          class: "auk-worktree-select",
          "aria-pressed": worktree.id === props.selectedId,
          onClick: () => emit("select", worktree),
        }, [
          h("span", { class: "auk-coding-status", "aria-hidden": true }),
          h("span", { class: "auk-worktree-main" }, [
            h("strong", worktree.name),
            h("small", worktree.branch ?? worktree.path),
            (worktree.agent || worktree.model)
              ? h("small", [worktree.agent, worktree.model].filter(Boolean).join(" · "))
              : undefined,
          ]),
          worktree.dirty ? h("span", { class: "auk-worktree-dirty", title: "Uncommitted changes" }, "●") : undefined,
          worktree.pinned ? h("span", { "aria-label": "Pinned" }, "★") : undefined,
        ]),
        h("div", { class: "auk-worktree-actions" }, [
          h("button", { type: "button", onClick: () => emit("open-terminal", worktree) }, labels.terminal),
          h("button", { type: "button", onClick: () => emit("review", worktree) }, labels.review),
        ]),
        worktree.error ? h("small", { class: "auk-coding-error", role: "alert" }, worktree.error) : undefined,
      ]));
      return h("section", { class: "auk-coding-surface auk-worktree-panel", "aria-label": labels.worktrees }, [
        h("header", { class: "auk-coding-header" }, [h("strong", labels.worktrees), h("span", String(props.worktrees.length))]),
        props.worktrees.length ? h("ul", { class: "auk-worktree-list" }, items) : h("p", { class: "auk-coding-empty" }, labels.empty),
      ]);
    };
  },
});

export const TerminalPanel: DefineComponent<TerminalPanelProps> = defineComponent({
  name: "AgentTerminalPanel",
  props: { session: { type: Object as PropType<TerminalSession>, required: true }, labels: labelsProp },
  emits: ["stop", "restart", "copy"],
  setup(props, { emit }) {
    return () => {
      const labels = mergeCodingSurfaceLabels(props.labels);
      const session = props.session;
      const running = session.status === "running" || session.status === "starting";
      return h("section", { class: "auk-coding-surface auk-terminal-panel", "aria-label": session.title }, [
        h("header", { class: "auk-coding-header" }, [
          h("div", [h("strong", session.title), session.cwd ? h("small", session.cwd) : undefined]),
          h("span", { "data-status": session.status }, session.status),
          h("div", { class: "auk-coding-actions" }, [
            running ? h("button", { type: "button", onClick: () => emit("stop", session) }, labels.stop) : h("button", { type: "button", onClick: () => emit("restart", session) }, labels.restart),
            h("button", { type: "button", onClick: () => emit("copy", session) }, "Copy"),
          ]),
        ]),
        session.command ? h("div", { class: "auk-terminal-command" }, [h("span", "$"), " ", session.command]) : undefined,
        h("pre", { class: "auk-terminal-output", "aria-live": running ? "polite" : undefined }, session.output || labels.empty),
        session.exitCode !== undefined ? h("footer", `exit ${session.exitCode}`) : undefined,
      ]);
    };
  },
});

export const BrowserPanel: DefineComponent<BrowserPanelProps> = defineComponent({
  name: "AgentBrowserPanel",
  props: { tab: { type: Object as PropType<BrowserTab>, required: true }, labels: labelsProp },
  emits: ["navigate", "back", "forward", "reload", "open-external"],
  setup(props, { emit, slots }) {
    const address = ref(props.tab.url);
    const src = computed(() => props.tab.previewUrl ?? (props.tab.embed ? props.tab.url : undefined));
    return () => {
      const labels = mergeCodingSurfaceLabels(props.labels);
      const tab = props.tab;
      return h("section", { class: "auk-coding-surface auk-browser-panel", "aria-label": tab.title || labels.browser }, [
        h("header", { class: "auk-browser-toolbar" }, [
          h("button", { type: "button", disabled: !tab.canGoBack, onClick: () => emit("back", tab), "aria-label": labels.back }, "‹"),
          h("button", { type: "button", disabled: !tab.canGoForward, onClick: () => emit("forward", tab), "aria-label": labels.forward }, "›"),
          h("button", { type: "button", onClick: () => emit("reload", tab), "aria-label": labels.reload }, "↻"),
          h("form", { onSubmit: (event: Event) => { event.preventDefault(); emit("navigate", address.value, tab); } }, [
            h("input", {
              value: address.value,
              "aria-label": "Address",
              onInput: (event: Event) => { address.value = (event.target as HTMLInputElement).value; },
            }),
          ]),
          h("button", { type: "button", onClick: () => emit("open-external", tab) }, labels.external),
        ]),
        h("div", { class: "auk-browser-content", "data-status": tab.status }, [
          src.value
            ? h("iframe", {
              title: tab.title || labels.browser,
              src: src.value,
              sandbox: "allow-forms allow-modals allow-popups allow-presentation allow-scripts",
            })
            : slots.fallback?.({ tab }) ?? h("div", { class: "auk-browser-placeholder" }, [
              h("strong", tab.title || labels.browser),
              h("span", tab.url),
              tab.error ? h("small", { role: "alert" }, tab.error) : undefined,
            ]),
        ]),
      ]);
    };
  },
});

export const DiffReviewPanel: DefineComponent<DiffReviewPanelProps> = defineComponent({
  name: "AgentDiffReviewPanel",
  props: { files: { type: Array as PropType<readonly DiffFile[]>, required: true }, selectedFileId: String, labels: labelsProp },
  emits: ["select-file", "decision"],
  setup(props, { emit }) {
    const localSelected = ref(props.selectedFileId ?? props.files[0]?.id);
    return () => {
      const labels = mergeCodingSurfaceLabels(props.labels);
      const selected = props.files.find((file) => file.id === (props.selectedFileId ?? localSelected.value));
      const fileButtons = props.files.map((file) => h("button", {
        key: file.id,
        type: "button",
        "data-status": file.status,
        "aria-pressed": file.id === selected?.id,
        onClick: () => { localSelected.value = file.id; emit("select-file", file); },
      }, [h("span", file.path), h("small", diffSummary(file))]));
      const content = selected
        ? [
          h("header", [h("strong", selected.path), h("small", diffSummary(selected))]),
          ...selected.hunks.map((hunk) => h("section", { class: "auk-diff-hunk", key: hunk.id }, [
            h("h3", hunk.header),
            h("pre", hunk.lines.map((line, index) => h("span", { key: index, "data-line-kind": line.kind }, [
              h("b", line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "), line.text, "\n",
            ]))),
          ])),
        ]
        : h("p", { class: "auk-coding-empty" }, labels.empty);
      return h("section", { class: "auk-coding-surface auk-diff-panel", "aria-label": labels.diff }, [
        h("header", { class: "auk-coding-header" }, [
          h("strong", labels.diff),
          h("span", `${props.files.length} files`),
          h("div", { class: "auk-coding-actions" }, [
            h("button", { type: "button", onClick: () => emit("decision", "request-changes", selected) }, labels.requestChanges),
            h("button", { type: "button", onClick: () => emit("decision", "approve", selected) }, labels.approve),
          ]),
        ]),
        h("div", { class: "auk-diff-layout" }, [
          h("nav", { class: "auk-diff-files", "aria-label": "Changed files" }, fileButtons.length ? fileButtons : h("p", { class: "auk-coding-empty" }, labels.empty)),
          h("div", { class: "auk-diff-content" }, content),
        ]),
      ]);
    };
  },
});
