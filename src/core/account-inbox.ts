import type { Actions, Capabilities, Outcome } from "./actions.js";
import { replayEvents } from "./reducer.js";
import { ProtocolError, type Entry } from "./types.js";
import { canonical, checkAnswers } from "./validation.js";

type Prompt = Extract<Entry, { kind: "approval" | "interaction" }>;
type Operation = "resolveApproval" | "answer";
type Intent<K extends Operation> = Parameters<NonNullable<Actions[K]>>[0];

export interface AccountInboxScope {
  accountId: string;
  /** A non-secret identifier renewed on sign-in or authorization changes. */
  authEpoch: string;
}
interface RequestScope {
  origin: string;
  executionEpoch: string;
  requestVersion: number;
}
export interface AccountInboxRequest extends RequestScope {
  sessionId: string;
  entry: Prompt;
  capabilities?: Pick<Capabilities, Operation>;
}
export interface AccountInboxSnapshot extends AccountInboxScope {
  version: 1;
  complete: true;
  revision: number;
  requests: readonly AccountInboxRequest[];
}
export type AccountInboxActions = {
  [K in Operation]?: (intent: Intent<K> & AccountInboxScope & RequestScope) => Outcome;
};
export interface AccountInboxItem extends AccountInboxRequest {
  key: string;
  actions: Pick<Actions, Operation>;
  /** An unresolved decision from a previous mount, never a new command. */
  recover(timeoutMs?: number): {
    summary: string;
    remainingMs: number;
    retry: () => Outcome;
  } | undefined;
}
export interface AccountInboxView extends AccountInboxScope {
  revision: number;
  items: readonly AccountInboxItem[];
}
export interface AccountInboxStore {
  getSnapshot(): AccountInboxView;
  subscribe(listener: () => void): () => void;
  replace(snapshot: AccountInboxSnapshot): boolean;
  dispose(): void;
}
export interface AccountInboxProps {
  inbox: AccountInboxStore;
  receiptTimeoutMs?: number;
}

const validId = (id: string) => typeof id === "string" && id.trim().length > 0;
const validVersion = (n: number) => Number.isSafeInteger(n) && n >= 0;
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// Reconstruct the public entry, retaining neither mutable caller objects nor
// extraneous fields from the authenticated host response.
function normalize(raw: AccountInboxRequest, scope: AccountInboxScope): AccountInboxRequest {
  if (!raw || typeof raw !== "object" ||
      ("accountId" in raw && raw.accountId !== scope.accountId) ||
      ("authEpoch" in raw && raw.authEpoch !== scope.authEpoch))
    throw new ProtocolError("Invalid inbox row scope");
  const { entry, origin, executionEpoch, sessionId, requestVersion, capabilities } = raw;
  if (!validId(origin) || !validId(executionEpoch) || !validId(sessionId) ||
      !validVersion(requestVersion) || entry?.status !== "pending" ||
      (entry.kind !== "approval" && entry.kind !== "interaction"))
    throw new ProtocolError("Invalid pending request");
  const state = replayEvents(sessionId, [{
    id: "inbox", version: 1, sequence: 1, sessionId,
    runId: entry.runId, createdAt: entry.createdAt,
    type: entry.kind + ".requested", data: JSON.parse(canonical(entry.request)),
  }]);
  const prompt = state.entries.get(entry.key);
  if (!prompt || prompt.id !== entry.id ||
      (prompt.kind !== "approval" && prompt.kind !== "interaction"))
    throw new ProtocolError("Inconsistent pending identity");
  return {
    entry: prompt, origin, executionEpoch, sessionId, requestVersion,
    capabilities: {
      resolveApproval: capabilities?.resolveApproval === true,
      answer: capabilities?.answer === true,
    },
  };
}

/** One store per authorization epoch. Only authenticated, complete lists may replace it. */
export function createAccountInbox(
  { accountId, authEpoch }: AccountInboxScope,
  actions: AccountInboxActions = {},
): AccountInboxStore {
  if (!validId(accountId) || !validId(authEpoch)) throw new ProtocolError("Invalid account scope");
  let current: AccountInboxView = freeze({ accountId, authEpoch, revision: -1, items: [] });
  let digest = "";
  let disposed = false;
  const listeners = new Set<() => void>();
  // Retire identities even after a complete snapshot has removed their bodies.
  const versions = new Map<string, number>();
  let visible = new Map<string, AccountInboxItem>();
  const attempts = new Map<string, { id: string; body: string; startedAt: number }>();

  function bind(request: AccountInboxRequest, key: string, revision: number): AccountInboxItem {
    const { entry, origin, executionEpoch, requestVersion, sessionId, capabilities } = request;
    const scope = {
      accountId, authEpoch, origin, executionEpoch, requestVersion,
      sessionId, runId: entry.runId, requestId: entry.id, continuation: entry.request.continuation,
    };
    const controls: Pick<Actions, Operation> = {};
    async function dispatch(
      intent: Intent<Operation>, body: string, send: () => Outcome,
    ) {
      if (disposed || current.revision !== revision || intent.sessionId !== sessionId ||
          intent.runId !== entry.runId || intent.requestId !== entry.id ||
          !validId(intent.clientRequestId) ||
          canonical(intent.continuation ?? null) !== canonical(entry.request.continuation ?? null))
        throw new ProtocolError("Stale or mismatched inbox action");
      const prior = attempts.get(key);
      if (prior && (prior.id !== intent.clientRequestId || prior.body !== body))
        throw new ProtocolError("A decision is awaiting confirmation");
      const attempt = { id: intent.clientRequestId, body, startedAt: Date.now() };
      attempts.set(key, attempt);
      try {
        await send();
      } catch (error) {
        // A late rejection cannot unlock a later retry or another version.
        if (!prior && attempts.get(key) === attempt) attempts.delete(key);
        throw error;
      }
    }
    const approve = actions.resolveApproval, answer = actions.answer;
    if (entry.kind === "approval" && capabilities?.resolveApproval && approve)
      controls.resolveApproval = intent => {
        if (!entry.request.options.some(o => o.id === intent.optionId))
          throw new ProtocolError("Unoffered option");
        const { optionId, clientRequestId } = intent;
        return dispatch(intent, optionId, () => approve({ ...scope, optionId, clientRequestId }));
      };
    if (entry.kind === "interaction" && capabilities?.answer && answer)
      controls.answer = intent => {
        checkAnswers(entry.request, intent.answers);
        const { clientRequestId } = intent;
        const body = canonical(intent.answers);
        return dispatch(intent, body, () => answer({ ...scope, clientRequestId, answers: JSON.parse(body) }));
      };
    function recover(timeoutMs = 30_000) {
      const prior = attempts.get(key);
      if (disposed || current.revision !== revision || !prior ||
          !(controls.resolveApproval || controls.answer)) return;
      const delay = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 &&
        timeoutMs <= 2_147_483_647 ? timeoutMs : 30_000;
      const deadline = prior.startedAt + delay;
      const answers = entry.kind === "interaction" ? JSON.parse(prior.body) : undefined;
      const summary = entry.kind === "approval"
        ? entry.request.options.find(o => o.id === prior.body)!.label
        : entry.request.questions.map(q => {
            const value = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
            const selected = Array.isArray(value) ? value : [value];
            const text = selected.map(id => q.options?.find(o => o.id === id)?.label ?? id).join(", ");
            return q.prompt + " · " + text;
          }).join(" · ");
      return {
        summary,
        remainingMs: Math.max(0, deadline - Date.now()),
        retry() {
          if (attempts.get(key) !== prior || Date.now() < deadline)
            throw new ProtocolError("Decision is already pending");
          const intent = { ...scope, clientRequestId: prior.id };
          // Go through the current scoped callbacks, including version and grant checks.
          return entry.kind === "approval"
            ? controls.resolveApproval!({ ...intent, optionId: prior.body })
            : controls.answer!({ ...intent, answers: JSON.parse(prior.body) });
        },
      };
    }
    return freeze({ ...request, key, actions: controls, recover });
  }

  function replace(snapshot: AccountInboxSnapshot): boolean {
    if (disposed || snapshot?.version !== 1 || snapshot.complete !== true ||
        snapshot.accountId !== accountId || snapshot.authEpoch !== authEpoch ||
        !validVersion(snapshot.revision) || !Array.isArray(snapshot.requests))
      throw new ProtocolError("Invalid account inbox snapshot");
    const { revision } = snapshot;
    if (revision < current.revision) return false;
    const requests = Array.from(snapshot.requests, row => normalize(row, { accountId, authEpoch }));
    const nextDigest = canonical(requests);
    if (revision === current.revision) {
      if (digest !== nextDigest) throw new ProtocolError("Conflicting inbox revision");
      return false;
    }
    const next = new Map<string, AccountInboxItem>();
    for (const request of requests) {
      const { entry, origin, sessionId, executionEpoch, requestVersion } = request;
      const identity = JSON.stringify([
        accountId, authEpoch, origin, sessionId, executionEpoch, entry.runId, entry.kind, entry.id,
      ]);
      if (next.has(identity)) throw new ProtocolError("Duplicate pending identity");
      const last = versions.get(identity);
      const old = visible.get(identity);
      if (last !== undefined && (requestVersion < last || (requestVersion === last &&
          (!old || canonical(old.entry) !== canonical(entry)))))
        throw new ProtocolError("Stale or conflicting request version");
      const key = JSON.stringify([identity, requestVersion]);
      next.set(identity, bind(request, key, revision));
    }
    // Validate the entire revision before retiring any prior handler or receipt.
    for (const [id, item] of visible)
      if (next.get(id)?.key !== item.key) attempts.delete(item.key);
    for (const [id, item] of next) versions.set(id, item.requestVersion);
    visible = next;
    digest = nextDigest;
    current = freeze({ accountId, authEpoch, revision, items: [...next.values()] });
    for (const notify of [...listeners]) notify();
    return true;
  }
  return Object.freeze({
    replace,
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      visible.clear();
      versions.clear();
      attempts.clear();
      digest = "";
      current = freeze({ ...current, items: [] });
      const notify = [...listeners];
      listeners.clear();
      for (const listener of notify) listener();
    },
  });
}
