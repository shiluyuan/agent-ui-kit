import type { DraftEvent, Payload } from "../core/types.js";
import { validatedDraft } from "./draft.js";

type Fields = Readonly<Record<string, unknown>>;
type Step = NonNullable<Payload<"activity.snapshot">["steps"]>[number];
export interface BlenderEvent {
  schemaVersion: 1;
  projectId?: string;
  sessionId?: string;
  runId: string;
  seq: number;
  type: string;
  payload: Fields;
  time?: string;
}
export interface BlenderContext {
  projectId: string;
  sessionId: string;
  runId: string;
}

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Fields : {};
}
function id(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}
function key(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,480}$/.test(value);
}
function label<T extends string>(labels: Record<string, T>, value: unknown) {
  return typeof value === "string" && Object.hasOwn(labels, value)
    ? labels[value] : undefined;
}
function changes(value: unknown) {
  const { created, modified, deleted } = fields(value);
  if (Array.isArray(created) && Array.isArray(modified) && Array.isArray(deleted))
    return `新增 ${created.length} · 修改 ${modified.length} · 移除 ${deleted.length}`;
}

// Only explicit file events are receipts. Nested tool and summary copies
// may have local paths, raw blobs, or belong to an earlier scene revision.
function file(kind: string, value: unknown, scope: BlenderContext) {
  const item = fields(value);
  if (!id(item.id) || item.projectId !== scope.projectId ||
      (item.runId !== undefined && item.runId !== scope.runId) ||
      (item.sessionId !== undefined && item.sessionId !== scope.sessionId)) return;
  const ref = { artifactId: kind + ":" + item.id, version: 1 };
  if (kind === "capture") {
    if (item.mime !== "image/jpeg" && item.mime !== "image/png") return;
    const [phase, view] = String(item.phase ?? "").split(":");
    const title = label({
      before: "操作前场景", after: "操作后场景", inspection: "检查画面", final: "结果检查",
    }, phase) ?? "场景截图";
    const side = label({ front: "正面", right: "右侧", top: "俯视", isometric: "透视" }, view);
    return { ...ref, title: side ? title + " · " + side : title, mediaType: item.mime };
  }
  if (kind === "snapshot") {
    const title = label({ "AI 操作前": "操作前恢复点", "AI 操作结果": "结果恢复点" }, item.name);
    return { ...ref, title: title ?? "场景恢复点", mediaType: "application/x-blender" };
  }
  const format = typeof item.name === "string" && item.name.match(/\.(glb|gltf|blend)$/i)?.[1].toLowerCase();
  const mediaType = label({
    glb: "model/gltf-binary", gltf: "model/gltf+json", blend: "application/x-blender",
  }, format);
  if (mediaType) return { ...ref, title: "scene." + format, mediaType };
}

function plan(p: Fields, revision: number) {
  if (!Array.isArray(p.steps) || !p.steps.length) return;
  const steps: Step[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of p.steps.entries()) {
    const s = fields(raw);
    const stepId = s.id ?? "step-" + (index + 1);
    if (!id(stepId) || ids.has(stepId) || typeof s.step !== "string" || !s.step.trim()) return;
    ids.add(stepId);
    // A blocked step may resume. It hasn't failed or been skipped.
    const status = label({
      pending: "pending", in_progress: "running", inProgress: "running",
      completed: "succeeded", blocked: "pending",
    }, s.status);
    if (!status) return;
    steps.push({
      id: stepId,
      label: s.status === "blocked" ? "受阻 · " + s.step : s.step,
      status,
    });
  }
  const ref = p.itemId ?? p.turnId ?? "current";
  if (!key(ref)) return;
  return {
    activityId: "plan:" + ref, revision, kind: "plan",
    title: p.itemId === "work-plan" ? "场景制作计划" : "执行计划",
    status: "running", steps,
    completed: steps.filter(s => s.status === "succeeded").length, total: steps.length,
  };
}

/** Project a persisted, authorized Blender Pilot event in run sequence order.
 * The host grants access to public message text, step labels and file IDs.
 * Replays must reuse the UI envelopes allocated for this source sequence. */
export function projectBlenderEvent(event: BlenderEvent, context: BlenderContext): DraftEvent[] {
  const { runId, projectId, sessionId } = context;
  if (!id(runId) || !id(projectId) || !id(sessionId) || event?.schemaVersion !== 1 ||
      event.runId !== runId || event.projectId !== projectId || event.sessionId !== sessionId ||
      !Number.isSafeInteger(event.seq) || event.seq < 1) return [];
  const p = fields(event.payload);
  const emit = (type: string, data: unknown) => [validatedDraft(runId, type, data)];
  const activity = (activityId: string, title: string, status = "ended") =>
    emit("activity.snapshot", { activityId, revision: event.seq, kind: "progress", title, status });
  switch (event.type) {
    case "run.status": {
      const { status } = p;
      if (status === "queued") return emit("run.status", { status });
      if (status === "running") return emit("run.started", {});
      if (status === "cancelling") return activity("phase", "正在停止 Blender 操作", "running");
      const title = label({
        succeeded: "Blender 任务完成", failed: "Blender 任务失败",
        cancelled: "Blender 任务已取消", interrupted: "Blender 任务中断",
      }, status);
      return title && typeof status === "string"
        ? [...activity("phase", title, status), ...emit("run.status", { status })] : [];
    }
    case "work.phase": {
      const title = label({
        preparing: "准备场景与恢复点", waiting_model: "等待模型响应", modeling: "正在操作 Blender",
        inspecting: "检查结构与画面", saving: "保存场景与结果",
      }, p.phase);
      return title ? activity("phase", title, "running") : [];
    }
    case "message.started":
    case "message.delta":
    case "message.completed": {
      const text = event.type === "message.delta" ? p.delta : p.text;
      const { itemId, phase } = p;
      if (!key(itemId) || typeof text !== "string" ||
          (phase !== undefined && phase !== "commentary" && phase !== "final_answer")) return [];
      return emit(event.type === "message.started" ? "message.snapshot" : event.type, {
        messageId: itemId, role: "assistant", text, ...(phase && { phase }),
      });
    }
    // update_work_plan emits both work.plan and plan.updated. Only the latter
    // also handles native plans and carries the public step labels.
    case "plan.updated": {
      const snapshot = plan(p, event.seq);
      return snapshot ? emit("activity.snapshot", snapshot) : [];
    }
    case "tool.started":
    case "tool.completed":
    case "tool.failed": {
      const { callId, name } = p;
      if (!key(callId) || !key(name)) return [];
      if (event.type === "tool.started") return emit("tool.started", { callId, name });
      return emit("tool.completed", {
        callId, name, status: event.type === "tool.failed" ? "failed" : "succeeded",
      });
    }
    case "scene.receipt": {
      const message = changes(p.receipt);
      return message && key(p.callId) ? emit("tool.progress", { callId: p.callId, message }) : [];
    }
    case "capture.created":
    case "snapshot.created":
    case "artifact.created": {
      const kind = event.type.split(".")[0];
      const saved = file(kind, p[kind], context);
      return saved ? emit("artifact.saved", saved) : [];
    }
    case "quality.inspection": {
      const inspection = fields(p.inspection);
      const { errorCount, warningCount } = fields(inspection.summary);
      if (inspection.projectId !== projectId ||
          typeof errorCount !== "number" || !Number.isSafeInteger(errorCount) || errorCount < 0 ||
          typeof warningCount !== "number" || !Number.isSafeInteger(warningCount) || warningCount < 0) return [];
      return activity("quality", `结构检查 · ${errorCount} 项错误 · ${warningCount} 项提醒`);
    }
    case "verification":
      return typeof p.passed === "boolean"
        ? activity("verification", p.passed ? "截图检查通过" : "截图仍需调整") : [];
    case "work.summary": {
      if (typeof p.saved !== "boolean") return [];
      const saved = p.saved ? "场景已保存" : "未确认保存";
      const check = p.verification === "passed" ? "检查通过" : "仍需检查";
      return activity("summary", [saved, check, changes(p.changes)].filter(Boolean).join(" · "));
    }
    // Native item diagnostics can duplicate local MCP calls and include
    // reasoning, commands and raw responses. Never forward them wholesale.
    default:
      return [];
  }
}
