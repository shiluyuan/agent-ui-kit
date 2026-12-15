import { ProtocolError, type DraftEvent } from "../core/types.js";
import { validatedDraft } from "./draft.js";

const stepStatuses = {
  pending: "pending",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  cancelled: "cancelled",
  blocked: "skipped",
  unconfirmed: "pending",
} as const;
type StepStatus = keyof typeof stepStatuses;
type Outcome = "succeeded" | "failed" | "cancelled";

/** Only the fields needed from a committed Kernel WorkflowSnapshot. */
export interface WorkflowProgress {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly version: string;
  readonly revision: number;
  readonly cancelled: boolean;
  readonly status: Outcome | "running" | "cancelling" | "unconfirmed";
  readonly steps: readonly { readonly id: string; readonly status: StepStatus }[];
}

export interface WorkflowProjection {
  workflowId: string;
  version: string;
  runId: string;
  activityId: string;
  title: string;
  /** Most recent snapshot projected into this activity in the same session. */
  previous?: WorkflowProgress;
  /** Return an authorized, public label. Native identifiers are private by default. */
  label?: (stepId: string, status: StepStatus) => string;
}

function identifier(value: string) {
  return typeof value === "string" && value.length <= 512 && value.trim() !== "";
}

function validate(s: WorkflowProgress) {
  if (
    s?.schemaVersion !== 1 || !identifier(s.id) || !identifier(s.version) ||
    !Number.isSafeInteger(s.revision) || s.revision < 1 ||
    typeof s.cancelled !== "boolean" ||
    !Array.isArray(s.steps) || s.steps.length < 1 || s.steps.length > 512
  ) throw new ProtocolError("Invalid workflow snapshot");
  const ids = new Set<string>();
  const statuses = new Set<StepStatus>();
  for (const step of s.steps) {
    if (
      !identifier(step?.id) || ids.has(step.id) ||
      typeof step.status !== "string" || !Object.hasOwn(stepStatuses, step.status)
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

const final = (status: string) =>
  status === "succeeded" || status === "failed" || status === "cancelled";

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
    if (previous.id !== snapshot.id || previous.version !== snapshot.version)
      throw new ProtocolError("Different workflow baseline");
    if (snapshot.revision < previous.revision) return [];
    const duplicate = snapshot.revision === previous.revision;
    if (
      previous.steps.length !== snapshot.steps.length ||
      previous.steps.some((step, i) =>
        step.id !== snapshot.steps[i].id ||
        ((duplicate || final(step.status)) && step.status !== snapshot.steps[i].status)
      ) ||
      (previous.cancelled && !snapshot.cancelled) ||
      (duplicate && previous.cancelled !== snapshot.cancelled) ||
      (!duplicate && final(previous.status))
    ) throw new ProtocolError("Conflicting workflow progress");
    if (duplicate) return [];
  }
  const steps = snapshot.steps.map(({ id, status }, i) => {
    const suffix = status === "blocked" || status === "unconfirmed" ? ` (${status})` : "";
    return {
      id: `step-${i + 1}`,
      label: label ? label(id, status) : `Step ${i + 1}${suffix}`,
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
