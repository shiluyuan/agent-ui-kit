import { check, copy, count, id, tasks, type ReadOptions, type WorkspaceCall } from "./common.js";
import type { TurnSummary } from "./window.js";

export interface AnswerRevision {
  kind: "branch" | "regenerate";
  sourceSessionId: string;
  questionId: string;
  runId: string;
  version: string;
}
export interface AnswerVersionHost {
  listAnswerVersions?: WorkspaceCall<
    { sessionId: string; questionId: string; before?: number; limit: number },
    { items: readonly TurnSummary[]; before: number | null }
  >;
}
export interface VersionView {
  questionId: string;
  runId: string;
  items: readonly TurnSummary[];
  before: number | null;
  selected?: string;
  loading?: boolean;
  error?: string;
}

export function versionHistory(
  settings: ReadOptions & { host: AnswerVersionHost },
  publish: () => void,
) {
  const jobs = tasks(settings);
  let state: Readonly<VersionView> | undefined;
  const slot = "history";
  function clear() {
    jobs.stop(slot);
    state = undefined;
  }
  function read(sessionId: string, row: TurnSummary, more: boolean) {
    const { questionId, runId } = row;
    const call = settings.host.listAnswerVersions;
    if (!call || (more && (!state?.before || state.runId !== runId || state.loading)))
      return Promise.resolve(false);
    const prev = more ? state : undefined;
    const before = prev?.before ?? undefined;
    const items = prev?.items ?? [];
    state = copy({
      questionId,
      runId,
      items,
      selected: prev?.selected,
      before: before ?? null,
      loading: true,
    });
    publish();
    return jobs.run(
      slot,
      (signal) => call({ sessionId, questionId, before, limit: 10 }, signal),
      (page) => {
        check(Array.isArray(page.items) && page.items.length <= 10);
        const known = new Set(items.map((x) => x.runId));
        let ceiling = before ?? Number.MAX_SAFE_INTEGER;
        for (const item of page.items) {
          check(
            item.questionId === questionId &&
              id(item.runId) &&
              !known.has(item.runId) &&
              typeof item.question === "string" &&
              typeof item.status === "string" &&
              (item.answer === null || typeof item.answer === "string") &&
              (item.version === null || id(item.version)) &&
              count(item.firstSequence) &&
              item.firstSequence < ceiling,
          );
          ceiling = item.firstSequence;
          known.add(item.runId);
        }
        check(
          page.before === null || (page.items.length > 0 && page.before === ceiling && ceiling > 0),
        );
        if (!more) check(page.items[0]?.runId === runId && page.items[0].version === row.version);
        state = copy({
          questionId,
          runId,
          items: [...items, ...page.items],
          before: page.before,
          selected: prev?.selected ?? page.items[1]?.runId ?? runId,
        });
        publish();
      },
      () => {
        state = copy({
          questionId,
          runId,
          items,
          before: before ?? null,
          selected: prev?.selected,
          error: "版本已变化或暂时无法读取，请刷新后重试",
        });
        publish();
      },
    );
  }
  function select(runId: string) {
    if (!state || state.loading || !state.items.some((row) => row.runId === runId)) return false;
    state = Object.freeze({ ...state, selected: runId });
    publish();
    return true;
  }
  return {
    clear,
    read,
    select,
    get: () => state,
    dispose() {
      clear();
      jobs.dispose();
    },
  };
}
