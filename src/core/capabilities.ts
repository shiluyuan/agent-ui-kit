import type { Render } from "./decision-views.js";

export type CapabilityKind = "runtime" | "model" | "skill" | "tool" | "mcp";
export type CapabilityState = "ready" | "blocked" | "disabled" | "unavailable";
export interface CapabilityScope {
  botId: string;
  conversationId: string;
  mode: "chat" | "task";
}
export interface CapabilityRef {
  kind: CapabilityKind;
  id: string;
}
export interface CapabilityIssue {
  state: Exclude<CapabilityState, "ready">;
  code: string;
  message: string;
}
export interface CapabilityItem extends CapabilityRef {
  label: string;
  description?: string;
  active?: boolean;
  state: CapabilityState;
  issues: readonly CapabilityIssue[];
  requires: readonly CapabilityRef[];
}
export interface CapabilityReport {
  scope: CapabilityScope;
  revision: string;
  items: readonly CapabilityItem[];
}
export interface CapabilityAction {
  id: string;
  label: string;
  disabled?: boolean;
}
export interface CapabilityCenterProps {
  report: CapabilityReport;
  labels?: Partial<CapabilityLabels>;
  busy?: boolean;
  actions?: (item: CapabilityItem) => readonly CapabilityAction[];
  onAction?: (item: CapabilityItem, actionId: string, revision: string) => void;
}

const english = {
  title: "Capabilities",
  search: "Search capabilities",
  kind: "Category",
  state: "Status",
  allKinds: "All categories",
  allStates: "All statuses",
  reset: "Reset filters",
  active: "In use",
  details: "View details",
  issues: "Reasons",
  requires: "Dependencies",
  empty: "No capabilities in this scope.",
  noMatches: "No matching capabilities.",
  kinds: {
    runtime: "Runtime",
    model: "Model",
    skill: "Skill",
    tool: "Tool",
    mcp: "MCP",
  },
  states: {
    ready: "Ready",
    blocked: "Blocked",
    disabled: "Disabled",
    unavailable: "Unavailable",
  },
};
export type CapabilityLabels = typeof english;
export const capabilityZhCN: CapabilityLabels = {
  title: "能力中心",
  search: "搜索能力",
  kind: "分类",
  state: "状态",
  allKinds: "全部分类",
  allStates: "全部状态",
  reset: "重置筛选",
  active: "使用中",
  details: "查看详情",
  issues: "原因",
  requires: "依赖",
  empty: "当前范围暂无能力。",
  noMatches: "没有符合条件的能力。",
  kinds: {
    runtime: "运行环境",
    model: "模型",
    skill: "技能",
    tool: "工具",
    mcp: "MCP",
  },
  states: {
    ready: "可用",
    blocked: "受阻",
    disabled: "已停用",
    unavailable: "不可用",
  },
};

export interface CapabilityFilter {
  search: string;
  kind: CapabilityKind | "";
  state: CapabilityState | "";
}
export function createCapabilityFilter(): CapabilityFilter {
  return { search: "", kind: "", state: "" };
}

// Reset both the filters and native <details> state on a scope change.
// A revision update in the same scope preserves the user's place.
export function capabilityScopeKey({ scope }: CapabilityReport) {
  return JSON.stringify([scope.botId, scope.conversationId, scope.mode]);
}
const refKey = ({ kind, id }: CapabilityRef) => JSON.stringify([kind, id]);
const normalize = (text: string) => text.normalize("NFKC").toLowerCase();

function options(
  all: string,
  defaults: Record<string, string>,
  labels: Record<string, string>,
) {
  return [
    { value: "", label: all },
    ...Object.keys(defaults).map((value) => ({ value, label: labels[value] })),
  ];
}

/** Derive controls from this report only. The host owns actions and permissions. */
export function capabilityCenterView(
  { report, labels: overrides, busy, actions, onAction }: CapabilityCenterProps,
  filter: CapabilityFilter = createCapabilityFilter(),
) {
  const labels = { ...english, ...overrides };
  const { revision, items } = report;
  const catalog = new Map(items.map((item) => [refKey(item), item]));
  const terms = normalize(filter.search.trim()).split(/\s+/).filter(Boolean);
  const rows = items.flatMap((item) => {
    if (
      (filter.kind && filter.kind !== item.kind) ||
      (filter.state && filter.state !== item.state)
    )
      return [];
    const dependencies = item.requires.map((ref) => {
      const match = catalog.get(refKey(ref));
      return [
        labels.kinds[ref.kind],
        match?.label || ref.id,
        ...(match ? [labels.states[match.state]] : []),
      ].join(" · ");
    });
    if (terms.length) {
      const haystack = normalize(
        [
          item.id,
          item.label,
          item.description,
          item.kind,
          labels.kinds[item.kind],
          ...item.issues.flatMap(({ code, message }) => [code, message]),
          ...item.requires.map(({ id }) => id),
          ...dependencies,
        ].join(" "),
      );
      if (!terms.every((term) => haystack.includes(term))) return [];
    }
    const controls = (actions?.(item) ?? []).map(({ id, label, disabled }) => {
      const locked = !!busy || !!disabled || !onAction;
      return {
        id,
        label,
        disabled: locked,
        run() {
          if (!locked) onAction(item, id, revision);
        },
      };
    });
    return [{ key: refKey(item), item, dependencies, actions: controls }];
  });
  return {
    labels,
    rows,
    kinds: options(labels.allKinds, english.kinds, labels.kinds),
    states: options(labels.allStates, english.states, labels.states),
    count: rows.length + " / " + items.length,
    empty: items.length ? labels.noMatches : labels.empty,
    filtered: !!(filter.search || filter.kind || filter.state),
  };
}

// Both bindings use native controls and inert text, including host-supplied
// labels and issue messages. No remote markup or executable action names.
export function renderCapabilityCenter<T>(
  h: Render<T>,
  props: CapabilityCenterProps,
  filter: CapabilityFilter,
  setFilter: (filter: CapabilityFilter) => void,
) {
  const { labels, kinds, states, rows, empty, count, filtered } =
    capabilityCenterView(props, filter);
  function select(key: "kind" | "state", choices: typeof kinds) {
    return h(
      "select",
      {
        "aria-label": labels[key],
        value: filter[key],
        onChange: (e: Event) =>
          setFilter({
            ...filter,
            [key]: (e.target as HTMLSelectElement).value,
          }),
      },
      ...choices.map(({ value, label }) =>
        h("option", { key: value, value }, label),
      ),
    );
  }
  function row({ key, item, dependencies, actions }: (typeof rows)[number]) {
    const { kind, state, issues } = item;
    return h(
      "li",
      {
        key,
        class: "auk-capability-item",
        "data-kind": kind,
        "data-state": state,
      },
      h(
        "div",
        { class: "auk-capability-heading" },
        h("span", { class: "auk-capability-kind" }, labels.kinds[kind]),
        h("strong", {}, item.label),
        ...(item.active
          ? [h("span", { class: "auk-capability-active" }, labels.active)]
          : []),
        h("span", { class: "auk-capability-state" }, labels.states[state]),
      ),
      ...(item.description ? [h("p", {}, item.description)] : []),
      ...(issues.length || dependencies.length
        ? [
            h(
              "details",
              {},
              h("summary", {}, labels.details),
              ...(issues.length
                ? [
                    h("strong", {}, labels.issues),
                    h(
                      "ul",
                      {},
                      ...issues.map((issue, index) =>
                        h(
                          "li",
                          { key: index, "data-state": issue.state },
                          issue.message,
                        ),
                      ),
                    ),
                  ]
                : []),
              ...(dependencies.length
                ? [
                    h("strong", {}, labels.requires),
                    h(
                      "ul",
                      {},
                      ...dependencies.map((text, index) =>
                        h("li", { key: index }, text),
                      ),
                    ),
                  ]
                : []),
            ),
          ]
        : []),
      ...(actions.length
        ? [
            h(
              "div",
              {
                class: "auk-capability-actions",
                role: "group",
                "aria-label": item.label,
              },
              ...actions.map((action) =>
                h(
                  "button",
                  {
                    key: action.id,
                    type: "button",
                    "data-action": action.id,
                    disabled: action.disabled,
                    onClick: action.run,
                  },
                  action.label,
                ),
              ),
            ),
          ]
        : []),
    );
  }
  return h(
    "section",
    { class: "auk-capability-center", "aria-label": labels.title },
    h(
      "div",
      { class: "auk-capability-filters" },
      h("input", {
        type: "search",
        "aria-label": labels.search,
        placeholder: labels.search,
        value: filter.search,
        onInput: (e: Event) =>
          setFilter({
            ...filter,
            search: (e.target as HTMLInputElement).value,
          }),
      }),
      select("kind", kinds),
      select("state", states),
    ),
    h(
      "div",
      { class: "auk-capability-summary" },
      h("span", { role: "status" }, count),
      ...(filtered
        ? [
            h(
              "button",
              {
                type: "button",
                onClick: (event: Event) => {
                  // Reset removes this button. Keep keyboard focus in the same center.
                  (event.currentTarget as HTMLButtonElement)
                    .closest(".auk-capability-center")
                    ?.querySelector<HTMLInputElement>('input[type="search"]')
                    ?.focus();
                  setFilter(createCapabilityFilter());
                },
              },
              labels.reset,
            ),
          ]
        : []),
    ),
    rows.length
      ? h("ul", { class: "auk-capability-list" }, ...rows.map(row))
      : h("p", { class: "auk-capability-empty" }, empty),
  );
}
