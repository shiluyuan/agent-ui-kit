"use client";
import { useState } from "react";
import { activityKey, groupWorkActivities, mirroredStep, type WorkActivity, type WorkActivityStatus, type WorkActivityGroup } from "../core/activity-stream.js";

export interface ActivityStreamProps {
  items: readonly WorkActivity[];
  onFile?: (path: string, item: WorkActivity) => void;
  locale?: "zh" | "en";
  groupThreshold?: number;
  className?: string;
  searchable?: boolean;
}

type Locale = NonNullable<ActivityStreamProps["locale"]>;
const copy = {
  zh: {
    name: "执行过程", search: "搜索步骤、文件或输出", empty: "没有匹配的步骤", output: "查看输出", code: "退出码",
    open: "打开文件", more: "另有", count: "步", time: "秒",
    pending: "待执行", running: "执行中", succeeded: "已完成", failed: "失败", blocked: "等待处理",
    denied: "已拒绝", unknown: "结果未知", cancelled: "已取消",
    interrupted: "已中断", skipped: "已跳过", ended: "已结束",
  },
  en: {
    name: "Activity", search: "Search steps, files or output", empty: "No matching steps", output: "Show output", code: "Exit",
    open: "Open file", more: "plus", count: "steps", time: "s",
    pending: "Pending", running: "Running", succeeded: "Complete", failed: "Failed", blocked: "Blocked",
    denied: "Denied", unknown: "Unknown", cancelled: "Cancelled",
    interrupted: "Interrupted", skipped: "Skipped", ended: "Ended",
  },
};

const marks: Record<WorkActivityStatus, string> = {
  succeeded: "✓", running: "●", failed: "×", denied: "×", unknown: "?", blocked: "!", cancelled: "–", pending: "○",
  interrupted: "!", skipped: "–", ended: "■",
};

function Status({ value, locale }: { value: WorkActivityStatus; locale: Locale }) {
  return <span className="auk-activity-mark" data-status={value} role="img" aria-label={copy[locale][value]}>
    {marks[value]}
  </span>;
}

function elapsed(ms: number | undefined, locale: Locale) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return;
  return ms < 1000 ? Math.round(ms) + " ms" : Number((ms / 1000).toFixed(1)) + " " + copy[locale].time;
}

function count(n: number | undefined) {
  return n !== undefined && Number.isSafeInteger(n) && n >= 0;
}

function Row({ item, locale, onFile, searching }: {
  item: WorkActivity; locale: Locale; onFile?: ActivityStreamProps["onFile"]; searching: boolean;
}) {
  const labels = copy[locale];
  const path = item.path ?? item.file;
  const time = elapsed(item.durationMs, locale);
  const status = item.status;
  const failure = status === "failed" || status === "denied" || status === "blocked" || status === "interrupted";
  // DSH reports a single step both on the activity and in its steps list.
  // Keep the nested evidence when the two statuses differ (interruption).
  const steps = mirroredStep(item) ? undefined : item.steps;
  return <li className="auk-activity-row" data-kind={item.kind} data-status={status}>
    <div className="auk-activity-line">
      <Status value={status} locale={locale} />
      <span className="auk-activity-title">{item.title}</span>
      {item.target && item.target !== path && <code className="auk-activity-target">{item.target}</code>}
      {path && (onFile
        ? <button className="auk-activity-file" type="button" aria-label={labels.open + " " + path} onClick={() => onFile(path, item)}>{path}</button>
        : <code className="auk-activity-file">{path}</code>)}
      {count(item.added) && <span className="auk-activity-add">+{item.added}</span>}
      {count(item.removed) && <span className="auk-activity-remove">−{item.removed}</span>}
      {!item.target && !!steps?.length && <span className="auk-activity-progress">{steps.filter(step => step.status === "succeeded").length} / {steps.length}</span>}
      {Number.isInteger(item.exitCode) && <span className="auk-activity-exit" data-error={item.exitCode !== 0}>{labels.code} {item.exitCode}</span>}
      {status !== "succeeded" && <span className="auk-activity-state" aria-hidden="true">{labels[status]}</span>}
      {time && <span className="auk-activity-time">{time}</span>}
    </div>
    {item.detail && <div className="auk-activity-detail">{item.detail}</div>}
    {!!steps?.length && <ol className="auk-activity-plan">
      {steps.map((step, index) => <li key={index}><Status value={step.status} locale={locale}/>{step.label}</li>)}
    </ol>}
    {item.output && <details className="auk-activity-output" open={searching || failure || !!item.exitCode || undefined}>
      <summary>{labels.output}</summary>
      <pre tabIndex={0} aria-label={item.title}>{item.output}</pre>
    </details>}
  </li>;
}

function groupTitle(group: Extract<WorkActivityGroup, { type: "group" }>, locale: Locale) {
  const titles = group.counts.slice(0, 3).map(({ title, count }) => count > 1 ? title + " × " + count : title);
  const rest = group.counts.slice(3).reduce((n, v) => n + v.count, 0);
  if (rest) titles.push([copy[locale].more, rest, copy[locale].count].join(" "));
  return titles.join(" · ");
}

export function ActivityStream({
  items, onFile, className, searchable = false, locale = "zh", groupThreshold,
}: ActivityStreamProps) {
  const [filter, setFilter] = useState("");
  const query = searchable ? filter.trim() : "";
  const groups = groupWorkActivities(items, { query, groupThreshold });
  const labels = copy[locale];
  if (!items.length) return null;
  const common = { onFile, locale, searching: !!query };
  return <section className={["auk-activity-stream", className].filter(Boolean).join(" ")} aria-label={labels.name}>
    {searchable && <input type="search" className="auk-activity-search" placeholder={labels.search}
      aria-label={labels.search} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />}
    {!groups.length && <div role="status">{labels.empty}</div>}
    {!!groups.length && <ol className="auk-activity-list">
      {groups.map(group => group.type === "item"
        ? <Row key={group.key} item={group.item} {...common}/>
        : <li key={group.key} className="auk-activity-group">
          <details>
            <summary>{groupTitle(group, locale)} <span>({group.items.length} {labels.count})</span></summary>
            <ol className="auk-activity-list">{group.items.map(item => <Row key={activityKey(item)} item={item} {...common} />)}</ol>
          </details>
        </li>)}
    </ol>}
  </section>;
}
