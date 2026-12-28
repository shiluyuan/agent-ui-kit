import { createClientRequestId } from "./actions.js";
import { isClosed, type AgentEvent, type Payload } from "./types.js";

/** expired is an additional workspace receipt, never inferred from a local timeout. */
export type PromptDeliveryStatus = Payload<"prompt.injection">["state"] | "expired";
export type PromptInjectionStatus = "idle" | "submitting" | PromptDeliveryStatus | "error";
export interface PromptInjectionRequest {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly clientRequestId: string;
  readonly text: string;
}
export interface PromptInjectionDelivery { readonly status: PromptDeliveryStatus; readonly error?: string; }
export interface PromptInjectionState {
  readonly status: PromptInjectionStatus;
  readonly error: string;
  readonly pending?: PromptInjectionRequest;
  readonly closed?: boolean;
}
interface InjectionReceipt {
  readonly state: PromptDeliveryStatus | "submitted";
  readonly delivery?: "deferred" | "applied";
  readonly sessionId?: string;
  readonly runId?: string;
  readonly clientRequestId?: string;
}
export interface PromptInjectionOptions {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly inject: (request: PromptInjectionRequest) => void | PromptInjectionDelivery | InjectionReceipt | Promise<unknown>;
  readonly receiptTimeoutMs?: number;
}

const messages = {
  zh: {
    deferred: "待投递",
    accepted: "引擎已接收",
    applied: "已加入当前提示",
    rejected: "投递已被拒绝",
    unconfirmed: "投递未确认，请先核对状态",
    expired: "本次投递已过期",
  },
  en: {
    deferred: "Waiting for delivery",
    accepted: "Accepted by the agent",
    applied: "Added to the current prompt",
    rejected: "Delivery was rejected",
    unconfirmed: "Delivery is unconfirmed. Check status before retrying.",
    expired: "Delivery expired",
  },
} satisfies Record<string, Record<PromptDeliveryStatus, string>>;

export function promptDeliveryMessage(state: PromptDeliveryStatus, locale: "zh" | "en" = "zh") {
  return messages[locale][Object.hasOwn(messages[locale], state) ? state : "unconfirmed"];
}

export const promptInjectionLabels = {
  ...messages.en,
  title: "Add to current prompt",
  placeholder: "Tell the agent something to consider…",
  submit: "Insert now",
  submitting: "Sending to the current prompt…",
  error: "Could not add to the current prompt",
};

export function promptInjectionMessage(state: PromptInjectionState, labels: typeof promptInjectionLabels) {
  if (state.status === "idle") return "";
  return state.error || labels[state.status];
}

function delivery(value: unknown, request: PromptInjectionRequest): PromptInjectionDelivery {
  // Legacy callbacks returned void only after confirming delivery.
  if (value === undefined) return { status: "accepted" };
  if (!value || typeof value !== "object") return { status: "unconfirmed" };
  const receipt = value as Record<string, unknown>;
  for (const key of ["sessionId", "runId", "clientRequestId", "expectedTurnId"] as const)
    if (key in receipt && receipt[key] !== request[key]) return { status: "unconfirmed" };
  const status = receipt.status ?? receipt.state;
  if (status === "submitted" || (status === "accepted" && receipt.delivery === "deferred"))
    return { status: "deferred" };
  if (typeof status === "string" && Object.hasOwn(messages.en, status))
    return {
      status: status as PromptDeliveryStatus,
      error: typeof receipt.error === "string" ? receipt.error : undefined,
    };
  return { status: "unconfirmed" };
}

/** Controls a live prompt injection. It is separate from the follow-up queue and steer/cancel. */
export function createPromptInjection(options: PromptInjectionOptions) {
  const timeout = options.receiptTimeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)
    throw new RangeError("Invalid prompt injection timeout");
  let state: PromptInjectionState = Object.freeze({ status: "idle", error: "" });
  let active: PromptInjectionRequest | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();
  const publish = (next: PromptInjectionState) => { state = Object.freeze(next); listeners.forEach((listener) => listener()); };
  const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const finish = (next: PromptInjectionState) => { clear(); active = undefined; publish(next); };
  const settle = (
    request: Pick<PromptInjectionRequest, "clientRequestId">,
    status: PromptDeliveryStatus,
    error = "",
  ) => {
    if (disposed || !active || active.clientRequestId !== request.clientRequestId ||
        !Object.hasOwn(messages.en, status)) return false;
    if (status === "deferred" || status === "unconfirmed") {
      // A late admission must not rewind the local timeout.
      if (state.status === "unconfirmed" && status === "deferred") return false;
      publish({ status, error, pending: active });
    } else finish({ status, error });
    return true;
  };
  const settleEvent = (event: AgentEvent) => {
    if (disposed || event.sessionId !== options.sessionId || event.runId !== options.runId) return false;
    if (event.type === "run.status" && isClosed(event.data.status) && !state.closed) {
      finish({ status: active ? "unconfirmed" : state.status, error: state.error, closed: true });
      return true;
    }
    if (event.type !== "prompt.injection" || !active ||
        event.data.clientRequestId !== active.clientRequestId) return false;
    // Unlike a local timeout, a committed unconfirmed receipt is terminal.
    if (event.data.state === "unconfirmed") {
      finish({ status: "unconfirmed", error: "" });
      return true;
    }
    return settle(event.data, event.data.state);
  };

  const submit = (text: string) => {
    if (disposed || state.closed || active || typeof text !== "string" || !text.trim()) return false;
    let clientRequestId: string;
    try { clientRequestId = createClientRequestId(); }
    catch { publish({ status: "rejected", error: "Cannot create a request ID" }); return false; }
    const request = Object.freeze({ sessionId: options.sessionId, runId: options.runId, expectedTurnId: options.expectedTurnId, clientRequestId, text });
    active = request;
    timer = setTimeout(() => settle(request, "unconfirmed"), timeout);
    publish({ status: "submitting", error: "", pending: request });
    if (active !== request) return false;
    try {
      Promise.resolve(options.inject(request)).then(
        (value: unknown) => {
          if (active !== request) return;
          const result = delivery(value, request);
          settle(request, result.status, result.error);
        },
        // A transport failure can happen after dispatch. Keep the ID and do
        // not echo an exception that could contain a request URL or payload.
        () => settle(request, "unconfirmed"),
      );
    } catch {
      if (active === request) finish({ status: "error", error: "" });
    }
    return true;
  };
  return Object.freeze({
    getSnapshot: () => state,
    subscribe(listener: () => void) { if (!disposed) listeners.add(listener); return () => listeners.delete(listener); },
    submit,
    settle,
    settleEvent,
    reset() { if (!disposed && !state.closed) finish({ status: "idle", error: "" }); },
    dispose() { disposed = true; clear(); active = undefined; listeners.clear(); },
  });
}
export type PromptInjectionController = ReturnType<typeof createPromptInjection>;
