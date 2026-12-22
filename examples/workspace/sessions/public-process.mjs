import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";

export function projectPublicProcess(fact) {
  // This sample never forwards raw tool I/O, model traces or private plan text.
  const d = fact.data;
  const emit = (data) => projectKernelEvent({ ...fact, data });
  if (fact.type === "reasoning.delta" || fact.type === "reasoning.completed")
    return d.visibility === "public-summary" && typeof d.text === "string"
      ? emit({ messageId: d.messageId, visibility: "public-summary", text: d.text })
      : [];
  if (fact.type === "tool.started")
    return emit({
      callId: d.callId,
      name: typeof d.name === "string" && /^[\p{L}\d_.:-]{1,80}$/u.test(d.name) ? d.name : "工具",
    });
  if (fact.type === "tool.completed") return emit({ callId: d.callId, status: d.status });
  if (fact.type === "tool.progress")
    return emit({
      callId: d.callId,
      message: "处理中",
      ...(Number.isSafeInteger(d.completed) &&
      Number.isSafeInteger(d.total) &&
      d.completed >= 0 &&
      d.completed <= d.total &&
      d.total > 0
        ? { completed: d.completed, total: d.total }
        : {}),
    });
  if (fact.type === "activity.snapshot")
    return emit({
      activityId: d.activityId,
      revision: d.revision,
      kind: d.kind,
      title: d.kind === "plan" ? "执行计划" : d.kind === "step" ? "执行步骤" : "任务进度",
      status: d.status,
    });
  if (fact.type === "activity.delta")
    return emit({
      activityId: d.activityId,
      baseRevision: d.baseRevision,
      revision: d.revision,
      changes: d.changes?.status ? { status: d.changes.status } : { title: "任务进度" },
    });

  return [];
}
