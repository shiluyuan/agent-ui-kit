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

export interface SessionRow {
  readonly sessionId: string;
  readonly title: string;
  readonly groupId: string | null;
  readonly starred: boolean;
  readonly archived: boolean;
  readonly unread: boolean;
  readonly pending: boolean;
  readonly active: { readonly runId: string } | null;
  readonly cursor: number;
  readonly readThrough: number;
  readonly lastActivityAt: number;
  readonly revision: number;
}
export interface SessionGroup {
  readonly groupId: string;
  readonly name: string;
  readonly position: number;
  readonly revision: number;
}
export interface DirectoryFilter {
  query?: string;
  groupId?: string | null;
  starred?: boolean;
  archived?: boolean;
  unread?: boolean;
  running?: boolean;
  pending?: boolean;
}
interface Rows {
  items: readonly SessionRow[];
  groups: readonly SessionGroup[];
  revision: number;
}
export interface DirectoryPage extends Rows {
  nextCursor: string | null;
}
export interface DirectoryChanges extends Rows {
  removed: readonly string[];
}
export type SessionEdit = Partial<Pick<SessionRow, "groupId" | "starred" | "archived" | "title">>;
export interface GroupEdit {
  groupId: string;
  name?: string;
  position?: number;
  remove?: boolean;
}
export interface DirectoryHost {
  listSessions: WorkspaceCall<DirectoryFilter & { cursor?: string; limit?: number }, DirectoryPage>;
  readDirectoryChanges?: WorkspaceCall<DirectoryFilter & { after: number }, DirectoryChanges>;
  updateSessionView?: WorkspaceCall<SessionEdit & { sessionId: string; revision: number }, unknown>;
  updateGroup?: WorkspaceCall<GroupEdit & { revision: number }, unknown>;
  markRead?: WorkspaceCall<{ sessionId: string; through: number }, unknown>;
}
export interface DirectoryView {
  sessions: readonly SessionRow[];
  groups: readonly SessionGroup[];
  revision: number;
  nextCursor: string | null;
  filter: Readonly<DirectoryFilter>;
  search: string;
  loading: boolean;
  error?: string;
}
export interface DirectoryOptions extends ReadOptions {
  host: DirectoryHost;
  pageSize?: number;
  filter?: DirectoryFilter;
  onChanges?: (changes: DirectoryChanges) => void;
}

function validate(page: Rows) {
  check(count(page.revision) && Array.isArray(page.items) && Array.isArray(page.groups));
  const keys = new Set<string>();
  for (const row of page.items) {
    check(
      id(row.sessionId) &&
        !keys.has(row.sessionId) &&
        typeof row.title === "string" &&
        count(row.cursor) &&
        count(row.revision) &&
        count(row.readThrough) &&
        Number.isFinite(row.lastActivityAt),
    );
    keys.add(row.sessionId);
  }
  keys.clear();
  for (const group of page.groups) {
    check(id(group.groupId) && !keys.has(group.groupId) && id(group.name) && count(group.revision));
    keys.add(group.groupId);
  }
}

export function createSessionDirectory(options: DirectoryOptions) {
  const { host, pageSize = 40 } = options;
  check(count(pageSize) && pageSize > 0);
  const initial = copy(options.filter ?? {});
  const view = store<DirectoryView>({
    sessions: Object.freeze([]),
    groups: Object.freeze([]),
    revision: -1,
    nextCursor: null,
    filter: initial,
    search: initial.query ?? "",
    loading: false,
  });
  const get = view.getSnapshot;
  const jobs = tasks({
    ...options,
    onDenied: () => {
      dispose();
      options.onDenied?.();
    },
  });
  const error = () => view.set({ loading: false, error: "目录暂不可用，请刷新" });
  let closed = false;
  let pages = 0;

  async function read(filter: DirectoryFilter, append: boolean, depth = 1): Promise<boolean> {
    if (closed) return false;
    const prior = get();
    if (append && (!prior.nextCursor || prior.loading)) return false;
    view.set({ loading: true, error: undefined });
    let invalid = false;
    const ok = await jobs.run(
      "directory",
      async (signal) => {
        let cursor = append ? (prior.nextCursor ?? undefined) : undefined;
        let revision = append ? prior.revision : -1;
        const rows = new Map((append ? prior.sessions : []).map((row) => [row.sessionId, row]));
        let page: DirectoryPage;
        let n = 0;
        do {
          page = await host.listSessions(
            { ...filter, limit: pageSize, ...(cursor ? { cursor } : {}) },
            signal,
          );
          signal.throwIfAborted();
          validate(page);
          if (revision >= 0 && revision !== page.revision) throw { code: "BAD_CURSOR" };
          revision = page.revision;
          check(page.nextCursor === null || (id(page.nextCursor) && cursor !== page.nextCursor));
          for (const row of page.items) rows.set(row.sessionId, row);
          cursor = page.nextCursor ?? undefined;
        } while (++n < depth && cursor);
        return {
          n,
          data: copy({
            sessions: [...rows.values()],
            groups: page.groups,
            revision,
            nextCursor: page.nextCursor,
            search: filter.query ?? "",
            filter,
          }),
        };
      },
      (result) => {
        if (prior.filter === filter) check(result.data.revision >= prior.revision);
        pages = append ? pages + 1 : result.n;
        view.set({ ...result.data, loading: false, error: undefined });
      },
      (reason) => {
        if (append && stale(reason)) invalid = true;
        else error();
      },
    );
    // Rebuild the previously loaded pages at one revision. Do not append
    // an old ordered page after a concurrent rename, move, or removal.
    return invalid ? read(filter, false, pages + 1) : ok;
  }
  function refresh(filter?: DirectoryFilter) {
    return read(filter ? copy(filter) : get().filter, false, filter ? 1 : Math.max(1, pages));
  }
  async function sync(): Promise<boolean> {
    if (closed || jobs.busy("directory")) return false;
    const state = get();
    const changes = host.readDirectoryChanges;
    if (!changes || state.revision < 0) return refresh();
    let reset = false;
    const ok = await jobs.run(
      "directory",
      (signal) => changes({ ...state.filter, after: state.revision }, signal),
      (delta) => {
        validate(delta);
        check(
          delta.revision >= state.revision && Array.isArray(delta.removed) && delta.removed.every(id),
        );
        const rows = new Map(state.sessions.map((row) => [row.sessionId, row]));
        for (const key of delta.removed) rows.delete(key);
        for (const row of delta.items) {
          check(!delta.removed.includes(row.sessionId));
          rows.set(row.sessionId, row);
        }
        const sessions = [...rows.values()].sort(
          (a, b) => b.lastActivityAt - a.lastActivityAt || a.sessionId.localeCompare(b.sessionId),
        );
        view.set({
          ...copy({ sessions, groups: delta.groups, revision: delta.revision }),
          error: undefined,
        });
        options.onChanges?.(delta);
      },
      (reason) => {
        if (stale(reason)) reset = true;
        else error();
      },
    );
    return reset ? refresh() : ok;
  }
  async function write(key: string, action: (signal: AbortSignal) => Promise<unknown>) {
    if (closed || jobs.busy(key)) return false;
    const ok = await jobs.run(
      key,
      action,
      () => {},
      () => {
        view.set({ error: "更改未确认，请刷新目录后核对" });
      },
    );
    if (ok && !closed && !jobs.busy("directory")) await sync();
    return ok;
  }
  function updateSession(sessionId: string, change: SessionEdit) {
    const row = get().sessions.find((item) => item.sessionId === sessionId);
    if (!host.updateSessionView || !row) return Promise.resolve(false);
    const input = copy({ ...change, sessionId, revision: row.revision });
    return write("row:" + sessionId, (signal) => host.updateSessionView!(input, signal));
  }
  function updateGroup(edit: GroupEdit) {
    if (!host.updateGroup) return Promise.resolve(false);
    const group = get().groups.find((item) => item.groupId === edit.groupId);
    const input = copy({ ...edit, revision: group?.revision ?? 0 });
    return write("group:" + edit.groupId, (signal) => host.updateGroup!(input, signal));
  }
  function markRead(sessionId: string, through: number) {
    if (!host.markRead || !count(through)) return Promise.resolve(false);
    return write("read:" + sessionId, (signal) => host.markRead!({ sessionId, through }, signal));
  }
  function dispose() {
    closed = true;
    jobs.dispose();
    view.close();
  }
  return {
    getSnapshot: get,
    subscribe: view.subscribe,
    refresh,
    sync,
    more: () => read(get().filter, true),
    updateSession,
    updateGroup,
    markRead,
    dispose,
  };
}
