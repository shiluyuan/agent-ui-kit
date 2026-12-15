import { ProtocolError, type DraftEvent } from "../core/types.js";
import { validatedDraft } from "./draft.js";

const stepStatuses = {
  pending: "pending",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  blocked: "skipped",
  skipped: "skipped",
  unconfirmed: "pending",
} as const;
type StepStatus = keyof typeof stepStatuses;
type Outcome = "succeeded" | "failed" | "cancelled";
type Approval = "pending" | "approved" | "denied";
interface StepProgress {
  readonly id: string;
  readonly status: StepStatus;
  readonly approval?: Approval;
}

/** Only the fields needed from a committed Kernel WorkflowSnapshot. */
export interface WorkflowProgress {
  readonly schemaVersion: 1;
  readonly planVersion?: 2;
  readonly planHash?: string;
  readonly id: string;
  readonly version: string;
  readonly revision: number;
  readonly cancelled: boolean;
  readonly stopReason?: "deadline" | "step-limit" | "cost-limit";
  readonly status: Outcome | "running" | "cancelling" | "unconfirmed";
  readonly steps: readonly StepProgress[];
}

export interface WorkflowProjection {
  workflowId: string;
  version: string;
  runId: string;
  activityId: string;
  title: string;
  /** Most recent snapshot projected into this activity in the same session. */
  previous?: WorkflowProgress;
  /** Return an authorized, public label. The optional gate state supports localized labels. */
  label?: (stepId: string, status: StepStatus, approval?: Approval) => string;
}

function identifier(value: string) {
  return typeof value === "string" && value.length <= 512 && value.trim() !== "";
}

const final = (status: string) =>
  status === "succeeded" || status === "failed" || status === "cancelled";

function validControls(s: WorkflowProgress) {
  if (s.planVersion === undefined) return s.planHash === undefined && s.stopReason === undefined;
  if (s.planVersion !== 2 || typeof s.planHash !== "string" || !/^[a-f0-9]{64}$/.test(s.planHash))
    return false;
  return s.stopReason === undefined ||
    (s.cancelled && ["deadline", "step-limit", "cost-limit"].includes(s.stopReason));
}

function validStep(s: WorkflowProgress, { status, approval }: StepProgress) {
  if (s.planVersion !== 2) return status !== "skipped" && approval === undefined;
  if (approval === undefined) return true;
  if (approval === "pending") return status === "pending" && !s.cancelled;
  if (approval === "denied") return status === "cancelled";
  return approval === "approved" &&
    (status === "running" || status === "unconfirmed" || final(status));
}

function validate(s: WorkflowProgress) {
  if (
    s?.schemaVersion !== 1 || !identifier(s.id) || !identifier(s.version) ||
    !Number.isSafeInteger(s.revision) || s.revision < 1 ||
    typeof s.cancelled !== "boolean" || !validControls(s) ||
    !Array.isArray(s.steps) || s.steps.length < 1 || s.steps.length > 512
  ) throw new ProtocolError("Invalid workflow snapshot");
  const ids = new Set<string>();
  const statuses = new Set<StepStatus>();
  for (const step of s.steps) {
    if (
      !identifier(step?.id) || ids.has(step.id) ||
      typeof step.status !== "string" || !Object.hasOwn(stepStatuses, step.status) ||
      !validStep(s, step)
    ) throw new ProtocolError("Invalid workflow step");
    ids.add(step.id);
    statuses.add(step.status);
  }
  // An unconfirmed receipt can be reconciled in a subsequent revision.
  const expected =
    statuses.has("running") || statuses.has("pending")
      ? s.cancelled ? "cancelling" : "running"
      : statuses.has("unconfirmed") ? "unconfirmed"
      : statuses.has("failed") ? "failed"
      : statuses.has("cancelled") ? "cancelled"
      : statuses.has("blocked") ? undefined : "succeeded";
  if (!expected || s.status !== expected)
    throw new ProtocolError("Inconsistent workflow status");
}

function stepConflict(before: StepProgress, after: StepProgress, duplicate: boolean, next: WorkflowProgress) {
  if (before.id !== after.id) return true;
  if (duplicate || final(before.status) || before.status === "skipped")
    return before.status !== after.status || before.approval !== after.approval;
  if (next.planVersion !== 2) return false;
  if (before.status === "running" || before.status === "unconfirmed") {
    // Reconciliation can confirm a receipt, never re-admit or skip an operation.
    return before.approval !== after.approval ||
      !(after.status === before.status || after.status === "unconfirmed" || final(after.status));
  }
  // A decision may be absent only when cancellation withdrew a waiting request.
  return before.approval === "pending" && after.approval === undefined &&
    !(next.cancelled && after.status === "cancelled");
}

/** Project a host-authorized workflow into a dedicated, still-open UI Run. */
export function projectWorkflowSnapshot(
  snapshot: WorkflowProgress,
  context: WorkflowProjection,
): DraftEvent[] {
  const { previous, runId, activityId, title, label } = context;
  validate(snapshot);
  if (snapshot.id !== context.workflowId || snapshot.version !== context.version)
    return [];
  if (previous !== undefined) {
    validate(previous);
    if (previous.id !== snapshot.id || previous.version !== snapshot.version ||
        previous.planVersion !== snapshot.planVersion || previous.planHash !== snapshot.planHash)
      throw new ProtocolError("Different workflow baseline");
    if (snapshot.revision < previous.revision) return [];
    const duplicate = snapshot.revision === previous.revision;
    if (
      previous.steps.length !== snapshot.steps.length ||
      previous.steps.some((step, i) => stepConflict(step, snapshot.steps[i], duplicate, snapshot)) ||
      (previous.cancelled && !snapshot.cancelled) ||
      (previous.cancelled && previous.stopReason !== snapshot.stopReason) ||
      (duplicate && previous.cancelled !== snapshot.cancelled) ||
      (!duplicate && final(previous.status))
    ) throw new ProtocolError("Conflicting workflow progress");
    if (duplicate) return [];
  }
  const steps = snapshot.steps.map(({ id, status, approval }, i) => {
    const suffix = approval === "pending" ? " (awaiting approval)"
      : approval === "denied" ? " (denied)"
      : status === "blocked" || status === "unconfirmed" ? ` (${status})` : "";
    return {
      id: `step-${i + 1}`,
      label: label ? label(id, status, approval) : `Step ${i + 1}${suffix}`,
      status: stepStatuses[status],
    };
  });
  const status = snapshot.status === "unconfirmed" ? "interrupted"
    : snapshot.status === "cancelling" ? "running" : snapshot.status;
  return [
    validatedDraft(runId, "activity.snapshot", {
      activityId,
      revision: snapshot.revision,
      kind: "plan",
      title,
      status,
      steps,
      completed: steps.filter(step => step.status === "succeeded").length,
      total: steps.length,
    }),
  ];
}
