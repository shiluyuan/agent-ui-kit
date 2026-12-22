import { createClientRequestId } from "../actions.js";
import { check, copy, id, store, tasks, type ReadOptions, type WorkspaceCall } from "./common.js";
import type { FileRevision } from "./window.js";

export interface ShareSelection {
  runId: string;
  messageId: string;
  version: string;
  files: readonly FileRevision[];
}
export interface AnswerPreview extends ShareSelection {
  text: string;
  files: readonly (FileRevision & { name?: string })[];
}
export interface ShareRecipient {
  recipientId: string;
  expiresAt: number;
}
export interface CreatedShare extends AnswerPreview {
  shareId: string;
  expiresAt: number;
}
type PreviewInput = ShareSelection & { sessionId: string };
type ShareInput = PreviewInput & ShareRecipient & { clientRequestId: string };
export interface AnswerShareHost {
  previewAnswerShare?: WorkspaceCall<PreviewInput, AnswerPreview>;
  createAnswerShare?: WorkspaceCall<ShareInput, CreatedShare>;
  revokeShare?: WorkspaceCall<{ sessionId: string; shareId: string }, unknown>;
}
export interface SharingView {
  state:
    | "closed"
    | "loading"
    | "preview"
    | "saving"
    | "unconfirmed"
    | "created"
    | "revoking"
    | "revoked"
    | "error";
  preview?: AnswerPreview;
  shareId?: string;
  recipient?: ShareRecipient;
}
function compare(selection: ShareSelection, preview: AnswerPreview) {
  check(
    selection.messageId === preview.messageId &&
      selection.version === preview.version &&
      selection.runId === preview.runId &&
      typeof preview.text === "string" &&
      preview.files.length === selection.files.length &&
      preview.files.every(
        (f, i) =>
          f.version === selection.files[i].version && f.resourceId === selection.files[i].resourceId,
      ),
  );
}

export function answerSharing(
  options: ReadOptions & { host: AnswerShareHost; requestId?: () => string },
) {
  const { host, requestId = createClientRequestId } = options;
  const view = store<SharingView>({ state: "closed" });
  const jobs = tasks(options);
  let target: PreviewInput | undefined;
  let submitted: ShareInput | undefined;
  function closeShare() {
    jobs.stop("share");
    target = submitted = undefined;
    view.set({ state: "closed", preview: undefined, recipient: undefined, shareId: undefined });
  }
  function previewShare(sessionId: string, selection: ShareSelection) {
    if (!host.previewAnswerShare || !host.createAnswerShare || jobs.busy("mutation"))
      return Promise.resolve(false);
    closeShare();
    const { runId, messageId, version, files } = selection;
    check(
      id(runId) && id(messageId) && id(version) && files.every((f) => id(f.version) && id(f.resourceId)),
    );
    const input = copy({
      sessionId,
      runId,
      messageId,
      version,
      files: files.map(({ resourceId, version }) => ({ resourceId, version })),
    });
    target = input;
    view.set({ state: "loading" });
    return jobs.run(
      "share",
      (signal) => host.previewAnswerShare!(input, signal),
      (value) => {
        compare(input, value);
        view.set({ preview: copy(value), state: "preview" });
      },
      () => view.set({ state: "error" }),
    );
  }
  function share(recipient: ShareRecipient) {
    const { preview, state } = view.getSnapshot();
    if (
      !preview ||
      !target ||
      !host.createAnswerShare ||
      (state !== "preview" && state !== "unconfirmed") ||
      !id(recipient.recipientId) ||
      !Number.isSafeInteger(recipient.expiresAt) ||
      recipient.expiresAt <= Date.now()
    )
      return Promise.resolve(false);
    if (
      submitted &&
      (submitted.recipientId !== recipient.recipientId || submitted.expiresAt !== recipient.expiresAt)
    )
      return Promise.resolve(false);
    const input =
      submitted ??
      copy({
        ...target,
        recipientId: recipient.recipientId,
        expiresAt: recipient.expiresAt,
        clientRequestId: requestId(),
      });
    submitted = input;
    view.set({ state: "saving", recipient: copy(recipient) });
    return jobs.run(
      "mutation",
      (signal) => host.createAnswerShare!(input, signal),
      (result) => {
        compare(input, result);
        check(
          id(result.shareId) && result.text === preview.text && result.expiresAt === input.expiresAt,
        );
        if (submitted === input) view.set({ state: "created", shareId: result.shareId });
      },
      () => {
        if (submitted === input) view.set({ state: "unconfirmed" });
      },
    );
  }
  function revokeShare() {
    const { shareId, state } = view.getSnapshot();
    if (!target || !shareId || !host.revokeShare || !["created", "error"].includes(state))
      return Promise.resolve(false);
    const input = { sessionId: target.sessionId, shareId };
    view.set({ state: "revoking" });
    return jobs.run(
      "mutation",
      (signal) => host.revokeShare!(input, signal),
      () => {
        if (view.getSnapshot().shareId === shareId) {
          closeShare();
          view.set({ state: "revoked" });
        }
      },
      () => {
        if (view.getSnapshot().shareId === shareId) view.set({ state: "error" });
      },
    );
  }
  return {
    subscribe: view.subscribe,
    getSnapshot: view.getSnapshot,
    previewShare,
    share,
    closeShare,
    revokeShare,
    dispose() {
      jobs.dispose();
      closeShare();
      view.close();
    },
  };
}
