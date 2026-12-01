import type { Entry, Payload } from "./types.js";
export type Capabilities = Partial<
  Record<
    | "pickAttachments"
    | "send"
    | "steer"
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
  entry: Pick<Entry, "key" | "createdAt">,
) {
  return JSON.stringify([sessionId, entry.key, entry.createdAt]);
}

export type ActionState = {
  status: "idle" | "submitting" | "accepted" | "error";
  error: string;
};
export const initialAction: ActionState = { status: "idle", error: "" };

/** Keep one pending intent and reuse its ID if transport fails for the same choice. */
export function createAction(notify: (state: ActionState) => void) {
  let locked = false,
    last: { key: string; id: string } | undefined;
  return async (
    key: string,
    action: (id: string) => Outcome,
    waitForEvent = true,
  ) => {
    if (locked) return false;
    locked = true;
    try {
      if (last?.key !== key) last = { key, id: crypto.randomUUID() };
      notify({ status: "submitting", error: "" });
      await action(last.id);
      if (waitForEvent) notify({ status: "accepted", error: "" });
      else {
        last = undefined;
        locked = false;
        notify(initialAction);
      }
      return true;
    } catch (e) {
      locked = false;
      notify({
        status: "error",
        error: e instanceof Error ? e.message : "Request failed",
      });
      return false;
    }
  };
}
