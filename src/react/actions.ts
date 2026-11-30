import { useRef, useState } from "react";
import type { Payload } from "../core/types.js";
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
/** Preserve identity after a transport error. A changed payload is a new user intent. */
export function useAction() {
  const lock = useRef(false),
    last = useRef<{ key: string; id: string } | null>(null);
  const [status, set] = useState<"idle" | "submitting" | "accepted" | "error">(
      "idle",
    ),
    [error, setError] = useState("");
  async function perform(
    key: string,
    action: (id: string) => Outcome,
    waitForEvent = true,
  ) {
    if (lock.current) return false;
    lock.current = true;
    try {
      if (!last.current || last.current.key !== key)
        last.current = { key, id: crypto.randomUUID() };
      set("submitting");
      setError("");
      await action(last.current.id);
      if (waitForEvent) set("accepted");
      else {
        last.current = null;
        set("idle");
        lock.current = false;
      }
      return true;
    } catch (e) {
      lock.current = false;
      setError(e instanceof Error ? e.message : "Request failed");
      set("error");
      return false;
    }
  }
  return {
    perform,
    status,
    error,
    busy: status === "submitting" || status === "accepted",
  };
}
