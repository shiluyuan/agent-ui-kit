export const scope = { accountId: "a", authEpoch: "login", workspaceId: "work" };
export const row = (sessionId, extras = {}) => ({
  sessionId,
  title: "会话 " + sessionId,
  groupId: null,
  starred: false,
  archived: false,
  pending: false,
  unread: true,
  active: null,
  cursor: 10,
  readThrough: 0,
  lastActivityAt: 25,
  revision: 0,
  ...extras,
});
export const turn = (id, extras = {}) => ({
  questionId: "q" + id,
  runId: "r" + id,
  question: "问题 " + id,
  answer: "回答 " + id,
  messageId: "m" + id,
  version: "7",
  toolCount: 1,
  createdAt: 123,
  firstSequence: 1,
  lastSequence: 10,
  authorId: "a",
  status: "succeeded",
  ...extras,
});
export const windowPage = (sessionId, extras = {}) => ({
  items: [turn(sessionId)],
  before: null,
  after: null,
  through: 10,
  pendingRequests: [],
  ...extras,
});
export const prompt = (sessionId = "A") => ({
  sessionId,
  runId: "run",
  sequence: 47,
  createdAt: "2026-12-22T12:00:00Z",
  type: "approval.requested",
  data: {
    requestId: "p",
    title: "是否批准？",
    options: [{ id: "ok", label: "批准一次", scope: "once", effect: "allow" }],
  },
});
export const receipt = ({ sessionId, clientRequestId, runId = "run" }, state = "accepted") => ({
  sessionId,
  clientRequestId,
  runId,
  state,
});
export function fixture(overrides = {}) {
  return {
    listSessions: async () => ({
      items: [row("A"), row("B")],
      groups: [],
      revision: 1,
      nextCursor: null,
    }),
    readTurnWindow: async ({ sessionId }) => windowPage(sessionId),
    listQuestions: async ({ sessionId }) => windowPage(sessionId),
    readRunDetails: async ({ sessionId, runId }) => ({
      events: [{ sessionId, runId, type: "tool.started", data: { name: "读取表格" }, sequence: 5 }],
      nextCursor: null,
      through: 10,
    }),
    submitTurn: async (body) => receipt(body),
    submitControl: async (body) => receipt(body),
    previewAnswerShare: async ({ runId, messageId, version, files }) => ({
      runId,
      messageId,
      version,
      text: "已选择的回答",
      files,
    }),
    createAnswerShare: async (body) => ({ ...body, shareId: "share-1", text: "已选择的回答" }),
    revokeShare: async () => ({ revoked: true }),
    ...overrides,
  };
}
