import type { Entry, Payload } from "./types.js";
export type Capabilities = Partial<
  Record<
    | "pickAttachments"
    | "send"
    | "steer"
    | "inject"
    | "openTask"
    | "cancel"
    | "answer"
    | "resolveApproval"
    | "openArtifact",
    boolean
  >
>;
export type Outcome = void | Promise<unknown>;
interface Intent {
  sessionId: string;
  clientRequestId: string;
}
export type AttachmentRef = {
  resourceId: string;
  label: string;
  mediaType?: string;
};
export interface Actions {
  pickAttachments?: (request: {
    sessionId: string;
  }) => Promise<readonly AttachmentRef[]> | readonly AttachmentRef[];
  send?: (
    req: Intent & { text: string; attachments?: readonly AttachmentRef[] },
  ) => Outcome;
  steer?: (
    req: Intent & { runId: string; expectedTurnId: string; text: string },
  ) => Outcome;
  /** Append a user note to the currently running prompt. The host lets the model decide how to use it. */
  inject?: (
    req: Intent & { runId: string; expectedTurnId: string; text: string },
  ) => Outcome;
  openTask?: (req: { sessionId: string; taskId: string }) => Outcome;
  cancel?: (req: Intent & { runId: string }) => Outcome;
  answer?: (
    req: Intent & {
      runId: string | null;
      requestId: string;
      answers: Payload<"interaction.answered">["answers"];
      continuation?: { originRunId: string; key: string };
    },
  ) => Outcome;
  resolveApproval?: (
    req: Intent & {
      runId: string | null;
      requestId: string;
      optionId: string;
      continuation?: { originRunId: string; key: string };
    },
  ) => Outcome;
  openArtifact?: (req: {
    sessionId: string;
    artifactId: string;
    version: number;
  }) => Outcome;
}

export function requestCardKey(
  sessionId: string,
  entry: Extract<Entry, { kind: "approval" | "interaction" }>,
) {
  // A durable decision (including expiry) retires the in-flight controller.
  return JSON.stringify([sessionId, entry.key, entry.createdAt, entry.status]);
}

export type ActionState = {
  status: "idle" | "submitting" | "accepted" | "unconfirmed" | "error";
  error: string;
};
export const initialAction: ActionState = { status: "idle", error: "" };

// Some WebViews and non-secure origins expose getRandomValues but not randomUUID.
export function createClientRequestId(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  if (typeof crypto?.getRandomValues !== "function")
    throw new Error("Cannot create a request ID without secure randomness");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/**
 * One controller per request. A timeout is ambiguous, not a rejection.
 * Never resend automatically or issue a different decision while ambiguous.
 * The host must deduplicate clientRequestId and settle each request once.
 */
export function createAction(
  notify: (state: ActionState) => void,
  receiptTimeoutMs = 30_000,
) {
  let disposed = false;
  let uncertain = false;
  let last: { key: string; id: string } | undefined;
  let active: { stop: () => void } | undefined;

  function clear() {
    active?.stop();
    active = last = undefined;
    uncertain = false;
  }
  function canSubmit(key: string) {
    return !disposed && !active && (!uncertain || key === last?.key);
  }
  async function perform(
    key: string,
    action: (id: string) => Outcome,
    waitForEvent = true,
    timeoutMs = receiptTimeoutMs,
  ) {
    if (!canSubmit(key)) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop!: () => void;
    const stopped = new Promise<false>((resolve) => {
      stop = () => {
        clearTimeout(timer);
        resolve(false);
      };
    });
    const attempt = { stop };
    active = attempt;
    try {
      if (last?.key !== key) last = { key, id: createClientRequestId() };
      const { id } = last;
      if (waitForEvent) {
        const delay = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 &&
          timeoutMs <= 2_147_483_647 ? timeoutMs : 30_000;
        // Count transport time as well, even if the request promise never settles.
        timer = setTimeout(() => {
          if (active !== attempt) return;
          active = undefined;
          uncertain = true;
          stop();
          notify({ status: "unconfirmed", error: "" });
        }, delay);
      }
      notify({ status: "submitting", error: "" });
      if (active !== attempt) return false;
      const sent = await Promise.race([
        Promise.resolve(action(id)).then(() => true),
        stopped,
      ]);
      if (!sent || active !== attempt) return false;
      if (waitForEvent) notify({ status: "accepted", error: "" });
      else {
        clear();
        notify(initialAction);
      }
      return true;
    } catch (e) {
      if (active !== attempt) return false;
      stop();
      active = undefined;
      notify({
        status: uncertain ? "unconfirmed" : "error",
        error: e instanceof Error ? e.message : "Request failed",
      });
      return false;
    }
  }
  return Object.assign(perform, {
    canSubmit,
    /** Called when the host confirms completion or replaces the request. */
    reset() {
      clear();
      if (!disposed) notify(initialAction);
    },
    dispose() {
      disposed = true;
      clear();
    },
  });
}
