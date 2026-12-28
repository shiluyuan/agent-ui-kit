import { createClientRequestId } from "./actions.js";
import type { AgentEvent, Payload } from "./types.js";

export type PromptInjectionStatus = "idle" | "submitting" | "accepted" | "deferred" | "unconfirmed" | "rejected" | "error";
export interface PromptInjectionRequest {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly clientRequestId: string;
  readonly text: string;
}
export type PromptDeliveryStatus = "deferred" | Payload<"prompt.injection">["state"];
export interface PromptInjectionDelivery { readonly status: PromptDeliveryStatus; readonly error?: string; }
export interface PromptInjectionState {
  readonly status: PromptInjectionStatus;
  readonly error: string;
  readonly pending?: PromptInjectionRequest;
}
export interface PromptInjectionOptions {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly inject: (request: PromptInjectionRequest) => void | PromptInjectionDelivery | { readonly state: PromptDeliveryStatus } | Promise<unknown>;
  readonly receiptTimeoutMs?: number;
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
  const clear = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const finish = (next: PromptInjectionState) => { clear(); active = undefined; publish(next); };
  const settle = (
    request: Pick<PromptInjectionRequest, "clientRequestId">,
    status: PromptDeliveryStatus,
    error = "",
  ) => {
    if (disposed || !active || active.clientRequestId !== request.clientRequestId) return false;
    if (status === "deferred" || status === "unconfirmed") {
      // Admission is provisional. Keep the same request available for a
      // matching receipt, including one replayed after a transport timeout.
      publish({ status, error, pending: active });
    } else if (status === "accepted" || status === "rejected") {
      finish({ status, error });
    } else return false;
    return true;
  };
  const settleEvent = (event: AgentEvent) =>
    event.type === "prompt.injection" && event.sessionId === options.sessionId &&
    event.runId === options.runId && settle(event.data, event.data.state);

  const delivery = (value: unknown): PromptInjectionDelivery => {
    // Older callbacks returned void only after confirming delivery.
    if (value === undefined) return { status: "accepted" };
    if (value && typeof value === "object") {
      const status = "status" in value ? value.status : "state" in value ? value.state : undefined;
      if (status === "accepted" || status === "deferred" || status === "rejected" || status === "unconfirmed")
        return { status, error: "error" in value && typeof value.error === "string" ? value.error : undefined };
    }
    return { status: "unconfirmed" };
  };
  const submit = (text: string) => {
    if (disposed || active || typeof text !== "string" || !text.trim()) return false;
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
          const result = delivery(value);
          settle(request, result.status, result.error);
        },
        (error: unknown) => { if (active === request) finish({ status: "error", error: error instanceof Error ? error.message : "Prompt injection failed" }); },
      );
    } catch (error) {
      if (active === request) finish({ status: "error", error: error instanceof Error ? error.message : "Prompt injection failed" });
    }
    return true;
  };
  return Object.freeze({
    getSnapshot: () => state,
    subscribe(listener: () => void) { if (!disposed) listeners.add(listener); return () => listeners.delete(listener); },
    submit,
    settle,
    settleEvent,
    reset() { if (!disposed) finish({ status: "idle", error: "" }); },
    dispose() { disposed = true; clear(); active = undefined; listeners.clear(); },
  });
}
export type PromptInjectionController = ReturnType<typeof createPromptInjection>;
