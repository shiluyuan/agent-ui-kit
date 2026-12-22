import { createClientRequestId } from "../actions.js";
import { createAccountInbox, type AccountInboxRequest } from "../account-inbox.js";
import { replayEvents } from "../reducer.js";
import { canonical } from "../validation.js";
import {
  check,
  copy,
  id,
  rejection,
  store,
  tasks,
  type ReadOptions,
  type WorkspaceCall,
  type WorkspaceScope,
} from "./common.js";
import {
  checkReceipt,
  type ControlInput,
  type SubmissionHost,
  type WorkspaceReceipt,
} from "./submission.js";
import type { PendingPrompt } from "./window.js";

export interface ControlHost extends SubmissionHost {
  /** Complete, authorized, actionable prompts. Never a paginated directory. */
  pendingRequests?: WorkspaceCall<Record<string, never>, readonly PendingPrompt[]>;
}
export type ControlTicket = Pick<
  ControlInput,
  "sessionId" | "clientRequestId" | "runId" | "type" | "requestId"
>;
export interface ControlPersistence {
  /** Bind both callbacks to the authenticated account, workspace and policy. */
  readControls?: () => readonly ControlTicket[];
  saveControls?: (tickets: readonly ControlTicket[]) => void;
}
const unresolved = (state: string) =>
  ["sending", "checking", "submitted", "unconfirmed"].includes(state);
export interface ControlRecord {
  input: Readonly<ControlInput>;
  state: "sending" | "checking" | WorkspaceReceipt["state"];
  receipt?: WorkspaceReceipt;
}
export type ControlAction = Omit<ControlInput, "clientRequestId"> & { clientRequestId?: string };
function request(prompt: PendingPrompt, enabled: boolean, origin: string): AccountInboxRequest {
  const { sessionId, runId, sequence, type, createdAt, data } = prompt;
  check(id(runId) && Number.isSafeInteger(sequence) && sequence > 0);
  const state = replayEvents(sessionId, [
    {
      version: 1,
      id: sessionId + "." + sequence,
      sessionId,
      runId,
      sequence: 1,
      type,
      createdAt,
      data,
    },
  ]);
  const entry = [...state.entries.values()][0];
  check(
    entry && (entry.kind === "approval" || entry.kind === "interaction") && entry.id === data.requestId,
  );
  return {
    entry,
    sessionId,
    origin,
    executionEpoch: runId,
    requestVersion: sequence,
    capabilities: { resolveApproval: enabled, answer: enabled },
  };
}
export function workspaceControls(
  options: ReadOptions &
    WorkspaceScope &
    ControlPersistence & {
      host: ControlHost;
      requestId?: () => string;
      onChange: () => void;
    },
) {
  const { host, requestId = createClientRequestId, accountId, authEpoch } = options;
  const view = store<{ controls: readonly ControlRecord[]; inboxError?: string; controlError?: string }>(
    { controls: Object.freeze([]) },
  );
  const jobs = tasks(options);
  let closed = false;
  let revision = 0;
  const inbox = createAccountInbox(
    { accountId, authEpoch },
    {
      resolveApproval: async ({ sessionId, runId, requestId, optionId, clientRequestId }) => {
        check(runId);
        await decide({ sessionId, runId, type: "approve", requestId, optionId, clientRequestId });
      },
      answer: async ({ sessionId, runId, requestId, answers, clientRequestId }) => {
        check(runId);
        await decide({ sessionId, runId, type: "answer", requestId, answers, clientRequestId });
      },
    },
  );
  if (options.readControls) {
    const seen = new Set<string>();
    const restored = options
      .readControls()
      .map(({ sessionId, clientRequestId, runId, type, requestId }) => {
        const key = JSON.stringify([sessionId, clientRequestId]);
        check(
          id(sessionId) &&
            id(clientRequestId) &&
            id(runId) &&
            !seen.has(key) &&
            ["approve", "answer", "cancel", "steer"].includes(type),
        );
        seen.add(key);
        if (type === "approve" || type === "answer") check(id(requestId));
        return {
          input: { sessionId, clientRequestId, runId, type, ...(requestId ? { requestId } : {}) },
          state: "submitted" as const,
        };
      });
    view.set({ controls: copy(restored) });
  }
  function refreshInbox() {
    if (!host.pendingRequests || closed) return Promise.resolve(false);
    return jobs.run(
      "inbox",
      (signal) => host.pendingRequests!({}, signal),
      (prompts) => {
        const requests = prompts.map((p) => {
          const blocked = view
            .getSnapshot()
            .controls.some(
              (row) =>
                unresolved(row.state) &&
                row.input.sessionId === p.sessionId &&
                row.input.runId === p.runId &&
                row.input.requestId === p.data.requestId,
            );
          return request(p, !!host.submitControl && !blocked, options.workspaceId);
        });
        inbox.replace({
          accountId,
          authEpoch,
          version: 1,
          complete: true,
          revision: ++revision,
          requests,
        });
        if (view.getSnapshot().inboxError) view.set({ inboxError: undefined });
      },
      () => view.set({ inboxError: "待办同步失败，请刷新" }),
    );
  }
  function save(record: ControlRecord) {
    const { clientRequestId, sessionId } = record.input;
    const prior = view
      .getSnapshot()
      .controls.filter(
        (row) => row.input.clientRequestId !== clientRequestId || row.input.sessionId !== sessionId,
      );
    const keep = prior.filter((row, i) => unresolved(row.state) || i >= prior.length - 47);
    const controls = Object.freeze([...keep, Object.freeze(record)]);
    let controlError: string | undefined;
    try {
      // Never persist a question answer, prompt, approval choice or steering text.
      options.saveControls?.(
        controls
          .filter((item) => unresolved(item.state))
          .map(({ input }) => ({
            sessionId: input.sessionId,
            runId: input.runId,
            clientRequestId: input.clientRequestId,
            type: input.type,
            ...(input.requestId ? { requestId: input.requestId } : {}),
          })),
      );
    } catch {
      controlError = "操作回执未能在本机保存";
    }
    view.set({ controls, controlError });
  }
  async function control(action: ControlAction, lookup = false) {
    const { sessionId, runId, type } = action;
    if (closed || !id(sessionId) || !id(runId) || !(lookup ? host.getReceipt : host.submitControl))
      return false;
    const clientRequestId = action.clientRequestId ?? requestId();
    const input = copy({ ...action, clientRequestId });
    const key = JSON.stringify([sessionId, clientRequestId]);
    if (jobs.busy(key)) return false;
    const prior = view
      .getSnapshot()
      .controls.find(
        (row) => row.input.clientRequestId === clientRequestId && row.input.sessionId === sessionId,
      );
    if (prior && canonical(prior.input) !== canonical(input)) return false;
    if (prior && !lookup) {
      if (prior.state === "submitted" || prior.state === "unconfirmed") return control(input, true);
      return prior.state === "accepted";
    }
    const pending = view
      .getSnapshot()
      .controls.some(
        (row) =>
          unresolved(row.state) &&
          row.input.sessionId === sessionId &&
          row.input.runId === runId &&
          row.input.type === type &&
          row.input.requestId === action.requestId &&
          row.input.clientRequestId !== clientRequestId,
      );
    if (pending) return false;
    save({ input, state: lookup ? "checking" : "sending" });
    let ok = false;
    await jobs.run(
      key,
      (signal) =>
        lookup
          ? host.getReceipt!({ sessionId, clientRequestId }, signal)
          : host.submitControl!(input, signal),
      (receipt) => {
        check(receipt);
        checkReceipt(input, receipt, true);
        save({ input, state: receipt.state, receipt: copy(receipt) });
        ok = receipt.state === "accepted" || receipt.state === "submitted";
      },
      (error) => {
        const reason = !lookup && rejection(error);
        if (reason)
          save({
            input,
            state: "rejected",
            receipt: copy({ sessionId, clientRequestId, runId, state: "rejected", reason }),
          });
        else save({ input, state: "unconfirmed" });
      },
    );
    if (!closed && !lookup) options.onChange();
    return ok;
  }
  async function reconcile() {
    if (!host.getReceipt || closed) return;
    await Promise.all(
      view
        .getSnapshot()
        .controls.filter((row) => row.state === "submitted" || row.state === "unconfirmed")
        .map((row) => control(row.input, true)),
    );
  }
  async function decide(input: ControlInput) {
    if (await control(input)) return;
    const record = view
      .getSnapshot()
      .controls.find((item) => item.input.clientRequestId === input.clientRequestId);
    if (record?.state !== "unconfirmed") throw Error("操作未确认，请核对待办");
  }
  return {
    subscribe: view.subscribe,
    getSnapshot: view.getSnapshot,
    reconcile,
    inbox,
    refreshInbox,
    control,
    dispose() {
      closed = true;
      jobs.dispose();
      inbox.dispose();
      view.close();
    },
  };
}
