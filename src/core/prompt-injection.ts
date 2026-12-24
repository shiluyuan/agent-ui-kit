import { createClientRequestId } from "./actions.js";

export type PromptInjectionStatus = "idle" | "submitting" | "accepted" | "deferred" | "unconfirmed" | "rejected" | "error";
export interface PromptInjectionRequest {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly clientRequestId: string;
  readonly text: string;
}
export interface PromptInjectionDelivery { readonly status: "accepted" | "deferred"; readonly error?: string; }\nexport interface PromptInjectionState {
  readonly status: PromptInjectionStatus;
  readonly error: string;
  readonly pending?: PromptInjectionRequest;
}
export interface PromptInjectionOptions {
  readonly sessionId: string;
  readonly runId: string;
  readonly expectedTurnId: string;
  readonly inject: (request: PromptInjectionRequest) => void | PromptInjectionDelivery | Promise<unknown>;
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
  const finish = (next: PromptInjectionState) => { clear(); active = undefined; publish(next); };\n  const delivery = (value: unknown): PromptInjectionDelivery => {\n    if (value && typeof value === "object" && "status" in value &&\n        (value.status === "accepted" || value.status === "deferred"))\n      return { status: value.status, error: "error" in value && typeof value.error === "string" ? value.error : undefined };\n    return { status: "accepted" };\n  };
  const submit = (text: string) => {
    if (disposed || active || typeof text !== "string" || !text.trim()) return false;
    let clientRequestId: string;
    try { clientRequestId = createClientRequestId(); }
    catch { publish({ status: "rejected", error: "Cannot create a request ID" }); return false; }
    const request = Object.freeze({ sessionId: options.sessionId, runId: options.runId, expectedTurnId: options.expectedTurnId, clientRequestId, text });
    active = request;
    publish({ status: "submitting", error: "", pending: request });
    timer = setTimeout(() => { if (active === request) publish({ status: "unconfirmed", error: "", pending: request }); }, timeout);
    try {
      Promise.resolve(options.inject(request)).then(
        (value: unknown) => { if (active === request) { const result = delivery(value); finish({ status: result.status, error: result.error ?? "" }); } },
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
    settle(request: Pick<PromptInjectionRequest, "clientRequestId">, status: "accepted" | "deferred" | "rejected", error = "") {
      if (disposed || !active || active.clientRequestId !== request.clientRequestId) return false;
      finish({ status, error }); return true;
    },
    reset() { if (!disposed) finish({ status: "idle", error: "" }); },
    dispose() { disposed = true; clear(); active = undefined; listeners.clear(); },
  });
}
export type PromptInjectionController = ReturnType<typeof createPromptInjection>;
