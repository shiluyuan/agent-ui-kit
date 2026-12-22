import {
  createAgentDesign,
  exportAgentDesign,
  importAgentDesign,
  workspaceComponents,
  type AgentDesign,
  type DesignOverrides,
} from "../agent-design.js";
import { themeVariables } from "../theme.js";
import type { Render } from "../decision-views.js";
import { workspaceLabels } from "../../workspace/index.js";
import { store, copy } from "./common.js";
import type { ConversationWorkspace } from "./workspace.js";
import type { ProcessGranularity } from "./turn-process.js";
import type { EventType } from "../types.js";
import type { ResultActions } from "./turn-result.js";

export interface TurnHistoryOptions {
  initialDesign?: AgentDesign;
  granularity?: ProcessGranularity;
  /** Live progress is opt-in. Historical runs always wait for an explicit click. */
  liveProcess?: boolean;
  /** Opt in to local presentation settings and portable design import/export. */
  configure?: boolean;
  results?: ResultActions;
}
export interface TurnHistoryProps {
  workspace: ConversationWorkspace;
  options?: TurnHistoryOptions;
}
const labels = { coarse: "粗", medium: "中", fine: "细" } as const;
const presets: Record<string, readonly EventType[]> = {
  思考摘要: ["reasoning.delta", "reasoning.completed"],
  工具过程: ["tool.started", "tool.progress", "tool.completed"],
  公开步骤: ["activity.snapshot", "activity.delta"],
};

/** Per mounted history. No event, tool content, or principal is ever serialized. */
export function createTurnDisplay(w: ConversationWorkspace, options: TurnHistoryOptions = {}) {
  const initial = createAgentDesign(options.initialDesign ?? "workbench");
  const state = store({
    design: copy(initial),
    mode: options.granularity ?? "medium",
    useColors: !!options.initialDesign,
    opened: new Map<string, boolean>(),
    error: "",
  });
  const get = state.getSnapshot;
  let nav = -1,
    automatic: string | undefined,
    manual: string | undefined;
  function update() {
    const s = w.getSnapshot();
    if (nav !== s.navigation || s.connection === "forbidden" || s.connection === "disposed") {
      nav = s.navigation;
      automatic = manual = undefined;
      state.set({ opened: new Map(), error: "" });
    }
    if (!options.liveProcess || !w.features.details) return;
    const { behavior } = get().design;
    const current = s.window?.items.find((item) => item.status === "running");
    if (automatic && automatic !== current?.runId) {
      const hide = s.detail?.runId === automatic && behavior.collapseOnComplete;
      automatic = undefined;
      if (hide) w.collapse();
    }
    if (
      !current ||
      current.runId === manual ||
      current.runId === automatic ||
      s.detail ||
      !behavior.expandWhileRunning
    )
      return;
    automatic = current.runId;
    void w.details(current.runId);
  }
  function configure(design: AgentDesign, useColors = get().useColors) {
    state.set({ design: copy(design), useColors, error: "" });
    update();
  }
  function change(part: DesignOverrides) {
    configure(createAgentDesign(get().design, part));
  }
  return {
    getSnapshot: get,
    subscribe: state.subscribe,
    connect() {
      const unsubscribe = w.subscribe(update);
      update();
      return unsubscribe;
    },
    config: !!options.configure,
    change,
    reset() {
      configure(initial, !!options.initialDesign);
      state.set({ mode: options.granularity ?? "medium", opened: new Map() });
    },
    mode(value: ProcessGranularity) {
      if (Object.hasOwn(labels, value)) state.set({ mode: value, opened: new Map() });
    },
    show(runId: string) {
      const s = w.getSnapshot();
      if (!s.window?.items.some((t) => t.runId === runId)) return;
      manual = runId;
      automatic = undefined;
      if (s.detail?.runId === runId) w.collapse();
      else void w.details(runId);
    },
    toggle(key: string, value: boolean) {
      const { opened, design } = get();
      if (design.behavior.respectManualToggle) automatic = undefined;
      const next = new Map(opened);
      if (next.size >= 256) next.delete(next.keys().next().value!);
      next.set(key, value);
      state.set({ opened: next });
    },
    importDesign(text: string) {
      try {
        configure(importAgentDesign(text), true);
        return true;
      } catch {
        state.set({ error: "无法导入，请检查配置版本、事件名和参数范围。" });
        return false;
      }
    },
  };
}
export type TurnDisplay = ReturnType<typeof createTurnDisplay>;
export function turnVariables(panel: TurnDisplay) {
  const { design, useColors } = panel.getSnapshot();
  if (!useColors && !panel.config) return;
  return themeVariables({ ...design.metrics, ...(useColors ? design.colors : {}) });
}

export function renderDisplayControls<T>(h: Render<T>, panel: TurnDisplay) {
  const { mode, design, error } = panel.getSnapshot();
  const button = (name: string, fn: () => void, attrs: Record<string, unknown> = {}) =>
    h("button", { type: "button", onClick: () => fn(), ...attrs }, name);
  const events = Object.entries(presets).map(([name, group]) => {
    const stages = group.includes("activity.snapshot");
    const on =
      (!stages || design.behavior.showCommentary) &&
      group.some((event) => design.events.includes(event));
    return button(
      name,
      () =>
        panel.change({
          events: on
            ? design.events.filter((event) => !group.includes(event))
            : [...new Set([...design.events, ...group])],
          ...(stages ? { behavior: { showCommentary: !on } } : {}),
        }),
      { "aria-pressed": on, key: name },
    );
  });
  const selected = (design.components ?? workspaceComponents).filter(
    (key) => key !== "references" || design.behavior.showEvidence,
  );
  const components = workspaceComponents.map((key) =>
    button(
      workspaceLabels[key],
      () =>
        panel.change({
          components: selected.includes(key)
            ? selected.filter((k) => k !== key)
            : [...selected, key],
          ...(key === "references" ? { behavior: { showEvidence: !selected.includes(key) } } : {}),
        }),
      { "aria-pressed": selected.includes(key), key },
    ),
  );
  const controls = (["showDuration", "collapseOnComplete", "expandWhileRunning"] as const).map(
    (key, i) =>
      button(
        ["工具耗时", "完成后收起", "执行时展开"][i],
        () => panel.change({ behavior: { [key]: !design.behavior[key] } }),
        { "aria-pressed": design.behavior[key], key },
      ),
  );
  function adjust(
    label: string,
    key: "fontSizeBody" | "lineHeight",
    min: number,
    max: number,
    step: number,
  ) {
    return h(
      "label",
      {},
      label,
      h("input", {
        type: "range",
        "aria-label": label,
        min,
        max,
        step,
        value: design.metrics[key],
        onInput: (e: Event) =>
          panel.change({ metrics: { [key]: (e.currentTarget as HTMLInputElement).valueAsNumber } }),
      }),
      h("output", {}, String(design.metrics[key])),
    );
  }
  return h(
    "div",
    { class: "auk-cws-prefs" },
    h(
      "div",
      { class: "auk-cws-row", role: "group", "aria-label": "过程粒度" },
      h("small", {}, "过程粒度"),
      ...(Object.keys(labels) as ProcessGranularity[]).map((v) =>
        button(labels[v], () => panel.mode(v), { key: v, "aria-pressed": mode === v }),
      ),
    ),
    h(
      "details",
      {},
      h("summary", {}, "显示设置"),
      h(
        "div",
        { class: "auk-cws-config" },
        h("div", { class: "auk-cws-row" }, h("small", {}, "过程"), ...events, ...controls),
        h("div", { class: "auk-cws-row" }, h("small", {}, "结果"), ...components),
        h(
          "div",
          { class: "auk-cws-row" },
          adjust("正文字号", "fontSizeBody", 12, 18, 1),
          adjust("行距", "lineHeight", 1.35, 2, 0.05),
        ),
        h(
          "form",
          {
            onSubmit: (e: Event) => {
              e.preventDefault();
              const area = (e.currentTarget as HTMLFormElement).querySelector("textarea")!;
              if (panel.importDesign(area.value)) area.value = "";
            },
          },
          h("textarea", {
            "aria-label": "界面配置 JSON",
            rows: 2,
            maxLength: 32768,
            placeholder: "粘贴界面配置 JSON，或导出当前配置",
          }),
          h(
            "div",
            { class: "auk-cws-row" },
            h(
              "button",
              {
                type: "button",
                onClick: (e: Event) => {
                  const area = (e.currentTarget as HTMLButtonElement).form!.querySelector(
                    "textarea",
                  )!;
                  area.value = exportAgentDesign(design);
                  area.focus();
                  area.select();
                },
              },
              "导出配置",
            ),
            h("button", { type: "submit" }, "应用配置"),
            button("恢复默认", panel.reset),
          ),
        ),
        ...(error ? [h("small", { role: "alert" }, error)] : []),
      ),
    ),
  );
}
