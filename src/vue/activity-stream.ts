import { defineComponent, h, ref, type DefineComponent, type PropType } from "vue";
import {
  activityKey,
  groupWorkActivities,
  mirroredStep,
  type WorkActivity,
  type WorkActivityGroup,
  type WorkActivityStatus,
} from "../core/activity-stream.js";

export interface ActivityStreamProps {
  items: readonly WorkActivity[];
  onFile?: (path: string, item: WorkActivity) => void;
  locale?: "zh" | "en";
  groupThreshold?: number;
  className?: string;
  searchable?: boolean;
}

const copy = {
  zh: {
    name: "执行过程", search: "搜索步骤、文件或输出", empty: "没有匹配的步骤", output: "查看输出", code: "退出码",
    open: "打开文件", more: "另有", count: "步", time: "秒", pending: "待执行", running: "执行中",
    succeeded: "已完成", failed: "失败", blocked: "等待处理", denied: "已拒绝", unknown: "结果未知",
    cancelled: "已取消", interrupted: "已中断", skipped: "已跳过", ended: "已结束",
  },
  en: {
    name: "Activity", search: "Search steps, files or output", empty: "No matching steps", output: "Show output", code: "Exit",
    open: "Open file", more: "plus", count: "steps", time: "s", pending: "Pending", running: "Running",
    succeeded: "Complete", failed: "Failed", blocked: "Blocked", denied: "Denied", unknown: "Unknown",
    cancelled: "Cancelled", interrupted: "Interrupted", skipped: "Skipped", ended: "Ended",
  },
} as const;
const marks: Record<WorkActivityStatus, string> = {
  succeeded: "✓", running: "●", failed: "×", denied: "×", unknown: "?", blocked: "!", cancelled: "–",
  pending: "○", interrupted: "!", skipped: "–", ended: "■",
};

function elapsed(ms: number | undefined, locale: "zh" | "en") {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return;
  return ms < 1000 ? Math.round(ms) + " ms" : Number((ms / 1000).toFixed(1)) + " " + copy[locale].time;
}

function Row(props: {
  item: WorkActivity;
  locale: "zh" | "en";
  onFile?: ActivityStreamProps["onFile"];
  searching: boolean;
}) {
  const labels = copy[props.locale];
  const path = props.item.path ?? props.item.file;
  const steps = mirroredStep(props.item) ? undefined : props.item.steps;
  const failure = props.item.status === "failed" || props.item.status === "denied" || props.item.status === "blocked" || props.item.status === "interrupted";
  const time = elapsed(props.item.durationMs, props.locale);
  const statusText = labels[props.item.status];
  return h("li", { key: activityKey(props.item), class: "auk-activity-row", "data-kind": props.item.kind, "data-status": props.item.status }, [
    h("div", { class: "auk-activity-line" }, [
      h("span", { class: "auk-activity-mark", "data-status": props.item.status, role: "img", "aria-label": statusText }, marks[props.item.status]),
      h("span", { class: "auk-activity-title" }, props.item.title),
      props.item.target && props.item.target !== path ? h("code", { class: "auk-activity-target" }, props.item.target) : null,
      path ? props.onFile
        ? h("button", { class: "auk-activity-file", type: "button", "aria-label": labels.open + " " + path, onClick: () => props.onFile!(path, props.item) }, path)
        : h("code", { class: "auk-activity-file" }, path) : null,
      props.item.added !== undefined && Number.isSafeInteger(props.item.added) && props.item.added >= 0 ? h("span", { class: "auk-activity-add" }, "+" + props.item.added) : null,
      props.item.removed !== undefined && Number.isSafeInteger(props.item.removed) && props.item.removed >= 0 ? h("span", { class: "auk-activity-remove" }, "−" + props.item.removed) : null,
      !props.item.target && steps?.length ? h("span", { class: "auk-activity-progress" }, `${steps.filter((step) => step.status === "succeeded").length} / ${steps.length}`) : null,
      Number.isInteger(props.item.exitCode) ? h("span", { class: "auk-activity-exit", "data-error": props.item.exitCode !== 0 }, `${labels.code} ${props.item.exitCode}`) : null,
      props.item.status !== "succeeded" ? h("span", { class: "auk-activity-state", "aria-hidden": "true" }, statusText) : null,
      time ? h("span", { class: "auk-activity-time" }, time) : null,
    ]),
    props.item.detail ? h("div", { class: "auk-activity-detail" }, props.item.detail) : null,
    steps?.length ? h("ol", { class: "auk-activity-plan" }, steps.map((step, index) => h("li", { key: index }, [
      h("span", { class: "auk-activity-mark", "data-status": step.status, role: "img", "aria-label": labels[step.status] }, marks[step.status]), step.label,
    ]))) : null,
    props.item.output ? h("details", { class: "auk-activity-output", open: props.searching || failure || props.item.exitCode !== undefined || undefined }, [
      h("summary", labels.output), h("pre", { tabindex: 0, "aria-label": props.item.title }, props.item.output),
    ]) : null,
  ]);
}

function groupTitle(group: Extract<WorkActivityGroup, { type: "group" }>, locale: "zh" | "en") {
  const labels = copy[locale];
  const titles = group.counts.slice(0, 3).map(({ title, count }) => count > 1 ? `${title} × ${count}` : title);
  const rest = group.counts.slice(3).reduce((total, item) => total + item.count, 0);
  if (rest) titles.push(`${labels.more} ${rest} ${labels.count}`);
  return titles.join(" · ");
}

export const ActivityStream: DefineComponent<ActivityStreamProps> = defineComponent({
  name: "AgentActivityStream",
  props: {
    items: { type: Array as unknown as PropType<readonly WorkActivity[]>, required: true },
    onFile: Function as PropType<ActivityStreamProps["onFile"]>,
    locale: String as PropType<ActivityStreamProps["locale"]>,
    groupThreshold: Number,
    className: String,
    searchable: Boolean,
  },
  setup(props) {
    const filter = ref("");
    return () => {
      if (!props.items.length) return null;
      const locale = props.locale ?? "zh";
      const query = props.searchable ? filter.value.trim() : "";
      const groups = groupWorkActivities(props.items, { query, groupThreshold: props.groupThreshold });
      const labels = copy[locale];
      const common = { locale, onFile: props.onFile, searching: Boolean(query) };
      return h("section", { class: ["auk-activity-stream", props.className].filter(Boolean).join(" "), "aria-label": labels.name }, [
        props.searchable ? h("input", { type: "search", class: "auk-activity-search", placeholder: labels.search, "aria-label": labels.search, value: filter.value, onInput: (event: Event) => { filter.value = (event.currentTarget as HTMLInputElement).value; } }) : null,
        !groups.length ? h("div", { role: "status" }, labels.empty) : h("ol", { class: "auk-activity-list" }, groups.map((group) => group.type === "item"
          ? Row({ item: group.item, ...common })
          : h("li", { key: group.key, class: "auk-activity-group" }, [
              h("details", [
                h("summary", `${groupTitle(group, locale)} (${group.items.length} ${labels.count})`),
                h("ol", { class: "auk-activity-list" }, group.items.map((item) => Row({ item, ...common }))),
              ]),
            ]))),
      ]);
    };
  },
});
