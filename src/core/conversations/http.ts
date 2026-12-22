import type { WorkspaceCall } from "./common.js";
import type { ConversationWorkspaceHost } from "./workspace.js";
import type { CreatedShare } from "./share.js";
import type { FileRevision } from "./window.js";

type Resource = FileRevision & { name: string; mediaType: string; bytes: number; content: unknown };
type ShareTarget = { sessionId?: string; shareId: string };
export interface WorkspaceHttpClient extends Required<ConversationWorkspaceHost> {
  readShare: WorkspaceCall<ShareTarget, CreatedShare>;
  readSharedFile: WorkspaceCall<ShareTarget & FileRevision, Resource>;
  readResult: WorkspaceCall<
    { sessionId: string; runId: string } & FileRevision,
    Resource & { runId: string }
  >;
}

/** Bind one instance to a verified identity. No credentials in the URL,
 * persisted responses, cross-origin cookie forwarding, or automatic retries. */
export function createWorkspaceHttpClient(
  baseURL = "/workspace",
  fetchImpl: typeof fetch = globalThis.fetch,
): WorkspaceHttpClient {
  function bind<I, O>(method: string): WorkspaceCall<I, O> {
    return async (input, signal) => {
      const response = await fetchImpl(baseURL.replace(/\/+$/, "") + "/" + method, {
        method: "POST",
        body: JSON.stringify(input),
        signal,
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
      });
      if (response.status !== 200) {
        const data = await response.json().catch(() => undefined);
        const code = typeof data?.error === "string" ? data.error : "HOST_ERROR";
        throw Object.assign(new Error("Workspace request failed"), {
          status: response.status,
          code,
        });
      }
      return response.json() as Promise<O>;
    };
  }
  return {
    listSessions: bind("listSessions"),
    listMemories:bind("listMemories"),changeMemory:bind("changeMemory"),
    readDirectoryChanges: bind("readDirectoryChanges"),
    updateSessionView: bind("updateSessionView"),
    updateGroup: bind("updateGroup"),
    markRead: bind("markRead"),
    listQuestions: bind("listQuestions"),
    listAnswerVersions: bind("listAnswerVersions"),
    readTurnWindow: bind("readTurnWindow"),
    readRunDetails: bind("readRunDetails"),
    pendingRequests: bind("pendingRequests"),
    describeSession: bind("describeSession"),
    submitTurn: bind("submitTurn"),
    submitControl: bind("submitControl"),
    getReceipt: bind("getReceipt"),
    previewAnswerShare: bind("previewAnswerShare"),
    createAnswerShare: bind("createAnswerShare"),
    readShare: bind("readShare"),
    readSharedFile: bind("readSharedFile"),
    revokeShare: bind("revokeShare"),
    readResult: bind("readResult"),
    delivery: bind("delivery"),
  };
}
