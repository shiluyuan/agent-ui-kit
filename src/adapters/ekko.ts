import { validatedDraft } from "./draft.js";
import type { DraftEvent } from "../core/types.js";

export interface EkkoPlan {
  runId: string;
  planId: string;
  revision: number;
  explanation?: string;
  executionState: "running" | "ended" | "interrupted" | "failed";
  plan: readonly {
    id: string;
    step: string;
    status: "pending" | "in_progress" | "completed";
  }[];
}
const stepStatus = {
  pending: "pending",
  in_progress: "running",
  completed: "succeeded",
} as const;
/** Project a committed, authorized RunTaskPlan snapshot, including its final revision. */
export function projectEkkoPlan(
  plan: EkkoPlan,
  context: { nativeRunId: string; runId: string; title: string },
): DraftEvent[] {
  if (plan.runId !== context.nativeRunId) return [];
  const steps = plan.plan.map((step) => ({
    id: step.id,
    label: step.step,
    status: stepStatus[step.status],
  }));
  const status =
    plan.executionState === "ended" &&
    steps.length > 0 &&
    steps.every((s) => s.status === "succeeded")
      ? "succeeded"
      : plan.executionState;
  return [
    validatedDraft(context.runId, "activity.snapshot", {
      activityId: plan.planId,
      revision: plan.revision,
      kind: "plan",
      title: context.title,
      ...(plan.explanation !== undefined && { explanation: plan.explanation }),
      status,
      steps,
    }),
  ];
}
