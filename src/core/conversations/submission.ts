import { createClientRequestId } from "../actions.js";
import type { Payload } from "../types.js";
import {
  check,
  copy,
  count,
  id,
  rejection,
  store,
  tasks,
  type ReadOptions,
  type WorkspaceCall,
} from "./common.js";
import type { AnswerRevision } from "./versions.js";
import type { FileRevision } from "./window.js";

export interface TurnDraft {
  text: string;
  useMemory?: boolean;
  references?: readonly (FileRevision & { selectionId?: string })[];
  modelId?: string;
  skills?: readonly { skillId: string; version: string }[];
  expectedConfigRevision?: string;
  resumeRunId?: string;
  required?: readonly string[];
}
export interface ReceiptKey {
  sessionId: string;
  clientRequestId: string;
}
export interface TurnInput extends TurnDraft, ReceiptKey {
  revise?: AnswerRevision;
  mode?: "queue" | "send";
}
export interface ControlInput extends ReceiptKey {
  type: "steer" | "approve" | "answer" | "cancel";
  runId: string;
  expectedTurnId?: string;
  requestId?: string;
  optionId?: string;
  answers?: Payload<"interaction.answered">["answers"];
  text?: string;
}
export interface WorkspaceReceipt extends ReceiptKey {
  state: "accepted" | "queued" | "rejected" | "unconfirmed" | "expired" | "submitted";
  reason?: string;
  runId?: string;
  questionId?: string;
  configRevision?: string;
  modelId?: string;
  skills?: TurnDraft["skills"];
  references?: TurnDraft["references"];
}
export interface SubmissionHost {
  submitTurn?: WorkspaceCall<TurnInput, WorkspaceReceipt>;
  submitControl?: WorkspaceCall<ControlInput, WorkspaceReceipt>;
  getReceipt?: WorkspaceCall<ReceiptKey, WorkspaceReceipt | null>;
}
export type SubmissionStatus = WorkspaceReceipt["state"] | "sending" | "checking" | "retryable";
export interface SubmissionState {
  input: Readonly<TurnInput>;
  revision: number;
  state: SubmissionStatus;
  receipt?: Readonly<WorkspaceReceipt>;
}
export interface SubmissionView {
  draft: Readonly<TurnDraft>;
  draftRevision: number;
  submission?: Readonly<SubmissionState>;
  /** Frozen queue entries outlive the next edit and the next send. */
  queued?: readonly SubmissionState[];
}
export interface SubmissionOptions extends ReadOptions {
  sessionId: string;
  host: SubmissionHost;
  requestId?: () => string;
  /** Previously saved in this same subject, workspace and session only. */
  initial?: SubmissionView;
  onAccepted?: (receipt: WorkspaceReceipt) => void;
  /** Verify both per-session capability and the selected run's delivery. */
  canResume?: (runId: string) => boolean;
}
export function checkReceipt(input: ReceiptKey, result: WorkspaceReceipt, control = false) {
  check(
    result &&
      result.clientRequestId === input.clientRequestId &&
      result.sessionId === input.sessionId &&
      [
        "accepted",
        "unconfirmed",
        "expired",
        "rejected",
        control ? "submitted" : "queued",
      ].includes(result.state),
  );
  if (control) check(result.runId === (input as ControlInput).runId);
}
function validate(draft: TurnDraft) {
  check(
    typeof draft.text === "string" &&
      (draft.useMemory === undefined || typeof draft.useMemory === "boolean"),
  );
  for (const file of draft.references ?? []) {
    check(
      id(file.resourceId) &&
        id(file.version) &&
        (file.selectionId === undefined || id(file.selectionId)),
    );
  }
  if (draft.modelId !== undefined) check(id(draft.modelId));
  if (draft.skills)
    check(
      Array.isArray(draft.skills) &&
        draft.skills.every((item) => id(item.skillId) && id(item.version)),
    );
  if (draft.resumeRunId !== undefined) check(id(draft.resumeRunId));
  if (draft.expectedConfigRevision !== undefined) check(id(draft.expectedConfigRevision));
  if (draft.required) check(Array.isArray(draft.required) && draft.required.every(id));
}
export function unsettled(state?: SubmissionStatus) {
  return (
    state === "sending" ||
    state === "checking" ||
    state === "unconfirmed" ||
    state === "retryable"
  );
}

export function createSubmission(options: SubmissionOptions) {
  const { host, sessionId, requestId = createClientRequestId } = options;
  check(id(sessionId));
  const view = store<SubmissionView>({
    draft: Object.freeze({ text: "" }),
    draftRevision: 0,
  });
  const get = view.getSnapshot;
  const jobs = tasks({
    ...options,
    onDenied: () => {
      dispose();
      options.onDenied?.();
    },
  });
  let closed = false;
  if (options.initial) {
    const { draft, draftRevision, submission } = options.initial;
    validate(draft);
    check(count(draftRevision));
    if (submission) {
      check(
        submission.input.sessionId === sessionId &&
          id(submission.input.clientRequestId) &&
          count(submission.revision) &&
          submission.revision <= draftRevision,
      );
      validate(submission.input);
    }
    // Reloads must reconcile first. Never replay an ambiguous write on mount.
    const queued =
      options.initial.queued ?? (submission?.state === "queued" ? [submission] : []);
    const seen = new Set();
    for (const item of queued) {
      validate(item.input);
      check(
        item.input.sessionId === sessionId &&
          id(item.input.clientRequestId) &&
          !seen.has(item.input.clientRequestId) &&
          item.input.mode === "queue" &&
          ["queued", "expired", "rejected", "unconfirmed"].includes(item.state),
      );
      seen.add(item.input.clientRequestId);
    }
    view.set(
      copy({
        draft,
        draftRevision,
        queued,
        ...(submission && (unsettled(submission.state) || submission.state === "queued")
          ? {
              submission: {
                ...submission,
                state:
                  submission.state === "queued"
                    ? ("queued" as const)
                    : ("unconfirmed" as const),
              },
            }
          : {}),
      }),
    );
  }
  async function reconcileQueue(key?: string) {
    if (!host.getReceipt || closed) return false;
    const items =
      get().queued?.filter(
        (row) =>
          (!key || row.input.clientRequestId === key) &&
          (row.state === "queued" || row.state === "unconfirmed"),
      ) ?? [];
    let confirmed = false;
    for (const entry of items) {
      const clientRequestId = entry.input.clientRequestId;
      const slot = "queue:" + clientRequestId;
      if (jobs.busy(slot)) continue;
      let accepted: WorkspaceReceipt | undefined;
      await jobs.run(
        slot,
        (signal) => host.getReceipt!({ sessionId, clientRequestId }, signal),
        (value) => {
          check(value);
          checkReceipt(entry.input, value);
          const receipt = copy(value);
          const previous = get();
          const next = Object.freeze({ ...entry, receipt, state: receipt.state });
          const queued =
            previous.queued?.flatMap((item) =>
              item.input.clientRequestId !== clientRequestId
                ? [item]
                : receipt.state === "accepted"
                  ? []
                  : [next],
            ) ?? [];
          if (receipt.state === "accepted") accepted = receipt;
          confirmed = true;
          view.set({
            queued: Object.freeze(queued),
            ...(previous.submission?.input.clientRequestId === clientRequestId
              ? { submission: next }
              : {}),
          });
        },
        () => {
          /* Retain the queued item while its receipt is unavailable. */
        },
      );
      if (!closed && accepted) options.onAccepted?.(accepted);
    }
    return confirmed;
  }
  function restoreDraft(input: Readonly<TurnInput>): Readonly<TurnDraft> {
    const { sessionId: _, clientRequestId: _key, mode: _mode, ...draft } = input;
    // Restoring text cannot silently re-enable memory. Frozen retries keep
    // their original payload and never pass through this draft helper.
    if (get().draft.useMemory === false) draft.useMemory = false;
    return copy(draft);
  }
  function restoreQueued(key: string) {
    const entry = get().queued?.find((row) => row.input.clientRequestId === key);
    if (closed || !entry || !["rejected", "expired"].includes(entry.state)) return false;
    view.set({
      draft: restoreDraft(entry.input),
      draftRevision: get().draftRevision + 1,
      queued: Object.freeze(get().queued?.filter((item) => item !== entry) ?? []),
    });
    return true;
  }
  function edit(patch: Partial<TurnDraft>, expectedRevision?: number) {
    if (closed || (expectedRevision !== undefined && expectedRevision !== get().draftRevision))
      return false;
    const draft = copy({ ...get().draft, ...patch });
    validate(draft);
    view.set({ draft, draftRevision: get().draftRevision + 1 });
    return true;
  }
  function restore() {
    const input = get().submission?.input;
    if (
      !input ||
      input.resumeRunId ||
      input.revise ||
      closed ||
      unsettled(get().submission?.state)
    )
      return false;
    view.set({ draft: restoreDraft(input), draftRevision: get().draftRevision + 1 });
    return true;
  }
  async function deliver(input: Readonly<TurnInput>, revision: number, lookup: boolean) {
    const { clientRequestId } = input;
    const set = (state: SubmissionStatus, receipt?: WorkspaceReceipt) =>
      view.set({ submission: Object.freeze({ input, revision, state, receipt }) });
    set(lookup ? "checking" : "sending");
    let accepted: WorkspaceReceipt | undefined;
    await jobs.run(
      "submit",
      (signal) =>
        lookup
          ? host.getReceipt!({ sessionId, clientRequestId }, signal)
          : host.submitTurn!(input, signal),
      (result) => {
        if (lookup && result === null) return set("retryable");
        check(result);
        checkReceipt(input, result);
        const receipt = copy(result);
        if (result.state === "accepted" || result.state === "queued") {
          accepted = receipt;
          // A continuation is a separate command. Its receipt can never own
          // the editable composer, including after a reload or retry.
          const same = !input.resumeRunId && !input.revise && revision === get().draftRevision;
          const submission = Object.freeze({ input, revision, state: result.state, receipt });
          view.set({
            submission,
            ...(result.state === "queued"
              ? { queued: Object.freeze([...(get().queued ?? []), submission]) }
              : {}),
            ...(same
              ? { draft: Object.freeze({ text: "" }), draftRevision: revision + 1 }
              : {}),
          });
        } else set(result.state, receipt);
      },
      (error) => {
        const reason = !lookup && rejection(error);
        if (reason)
          set("rejected", copy({ sessionId, clientRequestId, state: "rejected", reason }));
        else set("unconfirmed");
      },
    );
    if (!closed && accepted) options.onAccepted?.(accepted);
    return !!accepted;
  }
  function resume(resumeRunId: string) {
    const { draftRevision, submission } = get();
    if (
      closed ||
      !host.submitTurn ||
      !id(resumeRunId) ||
      !options.canResume?.(resumeRunId) ||
      unsettled(submission?.state) ||
      (submission?.input.resumeRunId === resumeRunId && submission.state === "accepted")
    )
      return Promise.resolve(false);
    const clientRequestId = requestId();
    check(id(clientRequestId));
    return deliver(
      copy({
        sessionId,
        clientRequestId,
        mode: "send" as const,
        text: "继续未完成的回答",
        resumeRunId,
      }),
      draftRevision,
      false,
    );
  }
  function revise(ref: AnswerRevision, text: string) {
    const { draftRevision, submission } = get();
    if (
      closed ||
      !host.submitTurn ||
      !text.trim() ||
      unsettled(submission?.state) ||
      ![ref.sourceSessionId, ref.questionId, ref.runId, ref.version].every(id) ||
      !["branch", "regenerate"].includes(ref.kind) ||
      (ref.kind === "branch") === (ref.sourceSessionId === sessionId) ||
      (submission?.state === "accepted" && submission.input.revise?.runId === ref.runId)
    )
      return Promise.resolve(false);
    const clientRequestId = requestId();
    check(id(clientRequestId));
    return deliver(
      copy({ sessionId, clientRequestId, text, revise: ref, mode: "send" as const }),
      draftRevision,
      false,
    );
  }
  function send(mode: "queue" | "send" = "send") {
    const { draft, draftRevision, submission } = get();
    if (
      closed ||
      !host.submitTurn ||
      "revise" in draft ||
      draft.resumeRunId !== undefined ||
      (!draft.text.trim() && !draft.references?.length) ||
      unsettled(submission?.state)
    )
      return Promise.resolve(false);
    const clientRequestId = requestId();
    check(id(clientRequestId));
    return deliver(copy({ ...draft, sessionId, clientRequestId, mode }), draftRevision, false);
  }
  function lookup() {
    const prior = get().submission;
    if (
      prior &&
      get().queued?.some((row) => row.input.clientRequestId === prior.input.clientRequestId)
    )
      return reconcileQueue(prior.input.clientRequestId);
    if (closed || !host.getReceipt || !prior || prior.state !== "unconfirmed")
      return Promise.resolve(false);
    return deliver(prior.input, prior.revision, true);
  }
  function retry() {
    const prior = get().submission;
    if (closed || !host.submitTurn || !prior || prior.state !== "retryable")
      return Promise.resolve(false);
    if (prior.input.resumeRunId && !options.canResume?.(prior.input.resumeRunId))
      return Promise.resolve(false);
    return deliver(prior.input, prior.revision, false);
  }
  function dispose() {
    closed = true;
    jobs.dispose();
    view.close();
  }
  return {
    getSnapshot: get,
    subscribe: view.subscribe,
    edit,
    send,
    revise,
    resume,
    check: lookup,
    retry,
    restore,
    reconcileQueue,
    restoreQueued,
    dispose,
  };
}
