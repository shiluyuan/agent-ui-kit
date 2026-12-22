import {
  check,
  copy,
  count,
  id,
  stale,
  store,
  tasks,
  type ReadOptions,
  type WorkspaceCall,
} from "./common.js";
import type { Payload } from "../types.js";

export interface PendingPrompt {
  sessionId: string;
  runId: string;
  sequence: number;
  type: "approval.requested" | "interaction.requested";
  data: Payload<"approval.requested"> | Payload<"interaction.requested">;
  createdAt: string;
}
export interface FileRevision {
  resourceId: string;
  version: string;
}
export interface QuestionSummary {
  questionId: string;
  runId: string;
  question: string;
  messageId: string | null;
  version: string | null;
  authorId: string | null;
  createdAt: number;
  status: string;
  toolCount: number;
  firstSequence: number;
  lastSequence: number;
}
export interface TurnSummary extends QuestionSummary {
  ownTurn?: boolean;
  answer: string | null;
  files?: readonly (FileRevision & { name?: string })[];
  delivery?: TurnDelivery["delivery"];
}
export interface WindowRequest {
  sessionId: string;
  questionId?: string;
  before?: string;
  after?: string;
  query?: string;
  limit?: number;
}
export interface QuestionPage<Row = QuestionSummary> {
  items: readonly Row[];
  before: string | null;
  after: string | null;
  through: number;
}
export interface TurnPage extends QuestionPage<TurnSummary> {
  pendingRequests?: readonly PendingPrompt[];
}
export interface RunDetail {
  runId: string;
  sessionId: string;
  sequence: number;
  type: string;
  createdAt: string;
  data: Readonly<Record<string, unknown>>;
}
export interface DetailPage {
  events: readonly RunDetail[];
  nextCursor: number | null;
  through: number;
}
export interface SessionDescription {
  version: 1;
  sessionId?: string;
  active: { runId: string } | null;
  expectedTurnId?: string;
  capabilities: {
    send?: boolean;
    cancel?: boolean;
    resume?: boolean;
    steer: boolean;
    queue: boolean;
    share: boolean;
    versionedReferences?: boolean;
    versions?: boolean;
    branch?: boolean;
    regenerate?: boolean;
    pinnedConfig?: boolean;
  };
}
export interface TurnDelivery {
  runId: string;
  delivery: "waiting" | "partial" | "ready" | "complete";
  tasks: readonly {
    taskId: string;
    required: boolean;
    status: string;
    result?: FileRevision;
    consumed: boolean;
  }[];
  unconfirmedTools: boolean;
  unavailableResults?: boolean;
  canResume: boolean;
}
export interface VisibleResult extends FileRevision {
  runId: string;
  name: string;
  bytes: number;
  mediaType: string;
  content: unknown;
}
export interface WindowHost {
  readResult?: WorkspaceCall<
    FileRevision & { sessionId: string; runId: string },
    VisibleResult
  >;
  describeSession?: WorkspaceCall<{ sessionId: string }, SessionDescription>;
  delivery?: WorkspaceCall<{ sessionId: string; runId: string }, TurnDelivery>;
  readTurnWindow: WorkspaceCall<WindowRequest, TurnPage>;
  listQuestions?: WorkspaceCall<WindowRequest, QuestionPage>;
  readRunDetails?: WorkspaceCall<
    { sessionId: string; runId: string; after?: number; limit?: number },
    DetailPage
  >;
}
export interface ResultPreview {
  runId: string;
  file: FileRevision;
  text?: string;
  name?: string;
  mediaType?: string;
  truncated?: boolean;
  error?: string;
  /** One prior, still authorized version of the same resource on the same run. */
  compareFrom?: { version: string; text: string };
}
export interface WindowView {
  window?: TurnPage;
  description?: SessionDescription;
  delivery?: TurnDelivery;
  deliveryError?: string;
  result?: ResultPreview;
  questions: readonly QuestionSummary[];
  questionPage?: QuestionPage;
  query: string;
  anchor?: string;
  newer: boolean;
  reading: boolean;
  searching: boolean;
  windowError?: string;
  searchError?: string;
  detail?: { runId: string; page?: DetailPage; loading: boolean; error?: string };
}
export interface WindowOptions extends ReadOptions {
  host: WindowHost;
  sessionId: string;
  windowSize?: number;
}
export type PageDirection = "older" | "newer";

const cursors = (page: QuestionPage | undefined, dir: PageDirection) =>
  dir === "older"
    ? page?.before && { before: page.before }
    : page?.after && { after: page.after };
function validate(page: QuestionPage, sessionId: string) {
  check(
    count(page.through) &&
      Array.isArray(page.items) &&
      (page.before === null || id(page.before)) &&
      (page.after === null || id(page.after)),
  );
  const seen = new Set<string>();
  for (const row of page.items) {
    check(
      !seen.has(row.questionId) &&
        id(row.questionId) &&
        id(row.runId) &&
        typeof row.question === "string" &&
        count(row.firstSequence) &&
        count(row.lastSequence) &&
        row.lastSequence <= page.through &&
        row.firstSequence <= row.lastSequence &&
        (!("sessionId" in row) || row.sessionId === sessionId),
    );
    seen.add(row.questionId);
  }
}

/** A window is an authorized projection, never an event checkpoint. */
export function createTurnWindow(options: WindowOptions) {
  const { host, sessionId, windowSize = 10 } = options;
  check(id(sessionId) && count(windowSize) && windowSize > 0);
  const view = store<WindowView>({
    questions: Object.freeze([]),
    reading: false,
    searching: false,
    query: "",
    newer: false,
  });
  const get = view.getSnapshot;
  const jobs = tasks({
    ...options,
    onDenied: () => {
      dispose();
      options.onDenied?.();
    },
  });
  let closed = false;
  let highWater = 0;
  function describe() {
    if (closed || !host.describeSession) return Promise.resolve(false);
    return jobs.run(
      "describe",
      (signal) => host.describeSession!({ sessionId }, signal),
      (value) => {
        check(
          value.version === 1 &&
            (value.sessionId === undefined || value.sessionId === sessionId),
        );
        check(value.capabilities && (value.active === null || id(value.active.runId)));
        view.set({ description: copy(value) });
      },
      () => view.set({ description: undefined }),
    );
  }
  function delivery(runId: string) {
    if (closed || !host.delivery || !get().window?.items.some((row) => row.runId === runId))
      return Promise.resolve(false);
    return jobs.run(
      "delivery",
      (signal) => host.delivery!({ sessionId, runId }, signal),
      (value) => {
        check(value.runId === runId && Array.isArray(value.tasks));
        view.set({ delivery: copy(value), deliveryError: undefined });
      },
      () => view.set({ delivery: undefined, deliveryError: "无法核对交付状态" }),
    );
  }
  function closeResult() {
    jobs.stop("file");
    if (get().result) view.set({ result: undefined });
  }
  function readResult(runId: string, { resourceId, version }: FileRevision) {
    const row = get().window?.items.find((item) => item.runId === runId);
    if (
      closed ||
      !host.readResult ||
      !row?.files?.some((f) => f.resourceId === resourceId && f.version === version)
    )
      return Promise.resolve(false);
    const file = Object.freeze({ resourceId, version });
    const prior = get().result;
    const compareFrom =
      prior?.runId === runId &&
      prior.file.resourceId === resourceId &&
      prior.file.version !== version &&
      !prior.truncated &&
      typeof prior.text === "string"
        ? Object.freeze({ version: prior.file.version, text: prior.text })
        : undefined;
    view.set({ result: Object.freeze({ runId, file }) });
    return jobs.run(
      "file",
      (signal) => host.readResult!({ sessionId, runId, resourceId, version }, signal),
      (data) => {
        check(
          data.runId === runId && data.resourceId === resourceId && data.version === version,
        );
        const text =
          typeof data.content === "string"
            ? data.content
            : JSON.stringify(data.content, null, 2);
        check(typeof text === "string");
        // Keep a bounded inert preview only. Applications can fetch the complete
        // authorized result via the same transport when explicitly requested.
        const limit = 16_384;
        const visible = get().window?.items.find((r) => r.runId === runId)?.files;
        const compare =
          text.length <= limit &&
          compareFrom &&
          visible?.some(
            (f) => f.resourceId === resourceId && f.version === compareFrom.version,
          );
        view.set({
          result: Object.freeze({
            runId,
            file,
            text: text.slice(0, limit),
            name: typeof data.name === "string" ? data.name.slice(0, 512) : resourceId,
            mediaType:
              typeof data.mediaType === "string" ? data.mediaType.slice(0, 128) : "text/plain",
            ...(compare ? { compareFrom } : {}),
            truncated: text.length > limit,
          }),
        });
      },
      () => view.set({ result: Object.freeze({ runId, file, error: "文件版本暂不可用" }) }),
    );
  }
  function collapse() {
    jobs.stop("detail");
    if (get().detail) view.set({ detail: undefined });
  }
  async function read(input: WindowRequest, reset = false): Promise<boolean> {
    if (closed) return false;
    view.set({ reading: true, windowError: undefined });
    let retry = false;
    const ok = await jobs.run(
      "window",
      (signal) => host.readTurnWindow(input, signal),
      (page) => {
        validate(page, sessionId);
        check(page.through >= (get().window?.through ?? 0));
        for (const item of page.items)
          check(item.answer === null || typeof item.answer === "string");
        for (const request of page.pendingRequests ?? [])
          check(request.sessionId === sessionId);
        const anchor = input.questionId ?? (page.after ? page.items[0]?.questionId : undefined);
        const { detail, result } = get();
        if (
          result &&
          !page.items.some(
            (row) =>
              row.runId === result.runId &&
              row.files?.some(
                (f) =>
                  f.resourceId === result.file.resourceId && f.version === result.file.version,
              ),
          )
        )
          closeResult();
        else if (
          result?.compareFrom &&
          !page.items.some(
            (row) =>
              row.runId === result.runId &&
              row.files?.some(
                (f) =>
                  f.resourceId === result.file.resourceId &&
                  f.version === result.compareFrom!.version,
              ),
          )
        )
          view.set({ result: Object.freeze({ ...result, compareFrom: undefined }) });
        if (detail && !page.items.some((row) => row.runId === detail.runId)) collapse();
        if (!page.items.some((row) => row.runId === get().delivery?.runId)) {
          jobs.stop("delivery");
          view.set({ delivery: undefined, deliveryError: undefined });
        }
        view.set({
          window: copy(page),
          reading: false,
          anchor,
          newer: highWater > page.through,
        });
      },
      (reason) => {
        retry = !reset && !!(input.before || input.after) && stale(reason);
        if (!retry) view.set({ reading: false, windowError: "本页暂不可用，请重试" });
      },
    );
    if (ok) await followOpenDetail();
    if (retry) {
      const questionId = get().anchor ?? get().window?.items[0]?.questionId;
      return read(
        { sessionId, limit: windowSize, ...(questionId ? { questionId } : {}) },
        true,
      );
    }
    return ok;
  }
  function jump(questionId?: string) {
    return read({ sessionId, limit: windowSize, ...(questionId ? { questionId } : {}) });
  }
  function page(direction: PageDirection) {
    const cursor = cursors(get().window, direction);
    return cursor ? read({ sessionId, limit: windowSize, ...cursor }) : Promise.resolve(false);
  }
  async function findQuestions(query: string, direction?: PageDirection): Promise<boolean> {
    const cursor = direction && cursors(get().questionPage, direction);
    if (!host.listQuestions || closed || (direction && (!cursor || query !== get().query)))
      return false;
    view.set({
      searching: true,
      query,
      searchError: undefined,
      ...(query === get().query
        ? {}
        : { questions: Object.freeze([]), questionPage: undefined }),
    });
    let reset = false;
    const ok = await jobs.run(
      "questions",
      (signal) =>
        host.listQuestions!(
          {
            sessionId,
            limit: windowSize,
            ...(query ? { query } : {}),
            ...(cursor || {}),
          },
          signal,
        ),
      (raw) => {
        validate(raw, sessionId);
        const questionPage = copy(raw);
        view.set({ questions: questionPage.items, questionPage, searching: false });
      },
      (error) => {
        reset = !!direction && stale(error);
        if (!reset) view.set({ searching: false, searchError: "无法加载问题，请重试" });
      },
    );
    return reset ? findQuestions(query) : ok;
  }
  function followOpenDetail() {
    const { detail, window } = get();
    if (detail?.loading || !detail?.page || detail.error || detail.page.nextCursor !== null)
      return;
    const row = window?.items.find((item) => item.runId === detail.runId);
    // A sparse page's through cursor includes filtered events. A tail read
    // starts there, never at the last event rendered on screen.
    if (!row || row.lastSequence <= detail.page.through) return;
    // Bound automatic loading to ten detail pages. Further reads require the
    // same explicit user action as historical pagination.
    if (detail.page.events.length >= 500) {
      const page = Object.freeze({ ...detail.page, nextCursor: detail.page.through });
      view.set({ detail: Object.freeze({ ...detail, page }) });
      return;
    }
    return requestDetails(detail.runId, true, true);
  }
  function details(runId: string, more = false) {
    return requestDetails(runId, more, false);
  }
  function requestDetails(runId: string, more: boolean, tail: boolean) {
    const current = get();
    if (
      !host.readRunDetails ||
      closed ||
      !current.window?.items.some((row) => row.runId === runId)
    )
      return Promise.resolve(false);
    const prior = more && current.detail?.runId === runId ? current.detail.page : undefined;
    if (
      more &&
      (current.detail?.loading ||
        !prior ||
        (tail ? prior.nextCursor !== null : prior.nextCursor === null))
    )
      return Promise.resolve(false);
    const after = tail ? prior?.through : (prior?.nextCursor ?? undefined);
    view.set({ detail: { runId, loading: true, page: prior } });
    return jobs.run(
      "detail",
      (signal) =>
        host.readRunDetails!(
          {
            sessionId,
            runId,
            ...(after !== undefined ? { after } : {}),
            limit: 50,
          },
          signal,
        ),
      (page) => {
        check(
          Array.isArray(page.events) &&
            count(page.through) &&
            page.through >= (prior?.through ?? 0),
        );
        let last = after ?? 0;
        for (const event of page.events) {
          check(
            event.sessionId === sessionId &&
              event.runId === runId &&
              count(event.sequence) &&
              event.sequence > last &&
              event.sequence <= page.through,
          );
          last = event.sequence;
        }
        check(
          page.nextCursor === null ||
            (count(page.nextCursor) &&
              page.nextCursor > (after ?? 0) &&
              page.nextCursor >= last &&
              page.nextCursor <= page.through),
        );
        const events = [...(prior?.events ?? []), ...page.events];
        view.set({ detail: copy({ runId, loading: false, page: { ...page, events } }) });
      },
      () => view.set({ detail: { runId, loading: false, page: prior, error: "过程暂不可用" } }),
    );
  }
  function sync(through?: number) {
    const current = get();
    if (through !== undefined && count(through)) highWater = Math.max(through, highWater);
    if (current.reading || closed) return Promise.resolve(false);
    if (!current.window) return jump();
    if (
      current.anchor &&
      current.window.items.some(
        (row) => row.questionId === current.anchor && row.status === "running",
      )
    )
      return jump(current.anchor);
    if (through !== undefined && current.window.through >= highWater && !current.windowError)
      return followOpenDetail() ?? Promise.resolve(true);
    if (current.anchor || current.window.after) {
      if (highWater > current.window.through) view.set({ newer: true });
      return Promise.resolve(true);
    }
    return jump();
  }
  function dispose() {
    closed = true;
    jobs.dispose();
    view.close();
  }
  return {
    getSnapshot: get,
    subscribe: view.subscribe,
    jump,
    page,
    sync,
    findQuestions,
    describe,
    delivery,
    details,
    collapse,
    readResult,
    closeResult,
    dispose,
  };
}
