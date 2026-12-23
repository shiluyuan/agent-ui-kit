import { createClientRequestId, type AttachmentRef } from "./actions.js";

/** Only authorized display metadata belongs in this view. The host retains execution inputs. */
export interface FollowupItem {
  readonly id: string;
  readonly text: string;
  readonly workspaceRef: string;
  readonly model: string;
  readonly attachmentScope: string;
  readonly attachments?: readonly Readonly<AttachmentRef>[];
  /** Opaque compatibility group for agent, mode, tool policy and other host constraints. */
  readonly batchKey?: string;
  readonly availability?: "ready" | "editing" | "incomplete" | "blocked" | "dispatching" | "unconfirmed";
}

export interface FollowupQueueSnapshot {
  readonly sessionId: string;
  readonly queueId: string;
  readonly revision: number;
  readonly paused: boolean;
  readonly complete: boolean;
  readonly items: readonly FollowupItem[];
}

export type FollowupInsertPosition = "back" | "next";

export type FollowupIntent =
  | { readonly type: "pause" | "resume" }
  | { readonly type: "edit"; readonly itemId: string; readonly text: string }
  | { readonly type: "move"; readonly itemId: string; readonly toIndex: number }
  | { readonly type: "withdraw"; readonly itemId: string }
  | { readonly type: "send"; readonly itemIds: readonly string[] }
  | {
      readonly type: "enqueue";
      readonly item: FollowupItem;
      /** back appends after existing items, next inserts before the current head. */
      readonly position?: FollowupInsertPosition;
    };

export interface FollowupRequestKey {
  readonly sessionId: string;
  readonly queueId: string;
  readonly clientRequestId: string;
}

/** Safe to persist separately from editable message text. */
export interface FollowupPending extends FollowupRequestKey {
  readonly expectedRevision: number;
  readonly sending: readonly string[];
}

export type FollowupQueueCommand = FollowupRequestKey & FollowupIntent & {
  readonly expectedRevision: number;
};

export type FollowupQueueReceipt = FollowupRequestKey & (
  | { readonly status: "applied" | "conflict" | "rejected"; readonly snapshot: FollowupQueueSnapshot }
  | { readonly status: "unconfirmed" }
);

const validId = (id: unknown): id is string =>
  typeof id === "string" && !!id.trim() && id.length <= 512;

function copySnapshot(source: FollowupQueueSnapshot): FollowupQueueSnapshot {
  const { sessionId, queueId, revision, paused, complete } = source;
  if (!validId(sessionId) || !validId(queueId) || !Number.isSafeInteger(revision) ||
      revision < 0 || typeof paused !== "boolean" || typeof complete !== "boolean" ||
      !Array.isArray(source.items)) throw new TypeError("Invalid follow-up queue");
  const ids = new Set<string>();
  const items = source.items.map((row: FollowupItem) => {
    const { id, text, workspaceRef, model, attachmentScope, batchKey, availability = "ready" } = row;
    if (!validId(id) || ids.has(id) || typeof text !== "string" ||
        ![workspaceRef, model, attachmentScope].every(validId) ||
        (batchKey !== undefined && !validId(batchKey)) ||
        !["ready", "editing", "incomplete", "blocked", "dispatching", "unconfirmed"].includes(availability))
      throw new TypeError("Invalid or duplicate follow-up item");
    ids.add(id);
    const attachments = row.attachments?.map(({ resourceId, label, mediaType }) => {
      if (!validId(resourceId) || typeof label !== "string" ||
          (mediaType !== undefined && typeof mediaType !== "string"))
        throw new TypeError("Invalid follow-up attachment");
      return Object.freeze({ resourceId, label, mediaType });
    });
    return Object.freeze({ id, text, workspaceRef, model, attachmentScope, batchKey,
      availability, attachments: attachments && Object.freeze(attachments) });
  });
  return Object.freeze({ sessionId, queueId, revision, paused, complete, items: Object.freeze(items) });
}

export function followupBatchBlock(snapshot: FollowupQueueSnapshot) {
  const { items } = snapshot;
  if (!snapshot.complete) return "incomplete";
  if (snapshot.paused) return "paused";
  if (items.length < 2) return "tooFew";
  const first = items[0];
  for (const row of items) {
    if (row.availability && row.availability !== "ready") return row.availability;
    if (!row.text.trim() && !row.attachments?.length) return "empty";
    if (row.workspaceRef !== first.workspaceRef) return "workspace";
    if (row.model !== first.model) return "model";
    if (row.attachmentScope !== first.attachmentScope) return "attachments";
    if (!row.batchKey || row.batchKey !== first.batchKey) return "policy";
  }
  return undefined;
}

function sameQueue(a: FollowupQueueSnapshot, b: FollowupRequestKey | FollowupQueueSnapshot) {
  return a.sessionId === b.sessionId && a.queueId === b.queueId;
}

/**
 * Pure proposal for a host transaction. Authenticate, check grants, deduplicate
 * the command and reserve the outbox atomically before performing any delivery.
 */
export function planFollowupCommand(source: FollowupQueueSnapshot, command: FollowupQueueCommand) {
  const snapshot = copySnapshot(source);
  if (!sameQueue(snapshot, command) || !validId(command.clientRequestId))
    throw new TypeError("Invalid follow-up command owner or request ID");
  if (command.expectedRevision !== snapshot.revision)
    return { status: "conflict", snapshot } as const;

  const blocked = (reason: string) => ({ status: "blocked", reason, snapshot } as const);
  let { paused } = snapshot;
  const items = [...snapshot.items];
  let sending: FollowupItem[] = [];
  if (!snapshot.complete) return blocked("incomplete");
  if (snapshot.revision === Number.MAX_SAFE_INTEGER) return blocked("revision");
  switch (command.type) {
    case "pause":
    case "resume":
      if (paused === (command.type === "pause")) return blocked("unchanged");
      paused = !paused;
      break;
    case "edit":
    case "withdraw":
    case "move": {
      const index = items.findIndex((item) => item.id === command.itemId);
      const item = items[index];
      if (!item || item.availability !== "ready") return blocked("unavailable");
      if (command.type === "edit") {
        if (typeof command.text !== "string" || (!command.text.trim() && !item.attachments?.length))
          return blocked("empty");
        if (item.text === command.text) return blocked("unchanged");
        items[index] = { ...item, text: command.text };
      } else if (command.type === "withdraw") items.splice(index, 1);
      else {
        const to = command.toIndex;
        if (!Number.isSafeInteger(to) || to < 0 || to >= items.length || index === to)
          return blocked("position");
        if (items.slice(Math.min(index, to), Math.max(index, to) + 1)
          .some((row) => row.availability !== "ready")) return blocked("unavailable");
        items.splice(to, 0, ...items.splice(index, 1));
      }
      break;
    }
    case "send": {
      if (paused) return blocked("paused");
      const ids = command.itemIds;
      if (!Array.isArray(ids) || !ids.length) return blocked("selection");
      if (ids.length === 1) {
        const index = items.findIndex((item) => item.id === ids[0]);
        const item = items[index];
        if (!item || item.availability !== "ready") return blocked("unavailable");
        if (!item.text.trim() && !item.attachments?.length) return blocked("empty");
        sending = items.splice(index, 1);
      } else {
        const reason = followupBatchBlock(snapshot);
        if (reason) return blocked(reason);
        if (ids.length !== items.length || items.some((item, i) => ids[i] !== item.id))
          return blocked("selection");
        sending = items.splice(0);
      }
      break;
    }
    case "enqueue": {
      if (!command.item || typeof command.item !== "object" ||
          (command.position !== undefined && command.position !== "back" && command.position !== "next"))
        return blocked("invalid");
      if (items.some((item) => item.id === command.item.id)) return blocked("duplicate");
      let item: FollowupItem;
      try {
        item = copySnapshot({
          ...snapshot,
          items: [command.item],
        }).items[0];
      } catch {
        return blocked("invalid");
      }
      if (item.availability !== "ready") return blocked("unavailable");
      if (!item.text.trim() && !item.attachments?.length) return blocked("empty");
      items.splice(command.position === "next" ? 0 : items.length, 0, item);
      break;
    }
    default:
      return blocked("unknown");
  }
  return {
    status: "ready",
    snapshot: copySnapshot({ ...snapshot, paused, items, revision: snapshot.revision + 1 }),
    sending: Object.freeze(sending),
  } as const;
}

type Answer = FollowupQueueReceipt | void;
export interface FollowupQueueOptions {
  submit?: (command: FollowupQueueCommand) => Answer | Promise<Answer>;
  /** Read an existing receipt only. Never dispatch here. */
  check?: (key: FollowupRequestKey) => Answer | Promise<Answer>;
  receiptTimeoutMs?: number;
  /** Restore a durable pending marker before enabling controls after reload. */
  unconfirmed?: FollowupPending;
}

export interface FollowupQueueState {
  readonly snapshot: FollowupQueueSnapshot;
  readonly status: "idle" | "pending" | "unconfirmed" | "conflict" | "rejected";
  readonly pending?: FollowupPending;
  readonly draft?: Readonly<{ itemId: string; text: string; revision: number }>;
}

/** One store per queue lifetime, shared by mounted controls in this tab. */
export function createFollowupQueue(source: FollowupQueueSnapshot, {
  submit, check, receiptTimeoutMs = 30_000, unconfirmed,
}: FollowupQueueOptions = {}) {
  if (!Number.isSafeInteger(receiptTimeoutMs) || receiptTimeoutMs < 1 || receiptTimeoutMs > 2_147_483_647)
    throw new RangeError("Invalid follow-up receipt timeout");
  const snapshot = copySnapshot(source);
  if (unconfirmed && (!sameQueue(snapshot, unconfirmed) || !validId(unconfirmed.clientRequestId) ||
      !Number.isSafeInteger(unconfirmed.expectedRevision) || unconfirmed.expectedRevision < 0 ||
      !Array.isArray(unconfirmed.sending) || !unconfirmed.sending.every(validId)))
    throw new TypeError("Invalid pending follow-up key");
  let state: FollowupQueueState = Object.freeze({
    snapshot, status: unconfirmed ? "unconfirmed" : "idle",
    pending: unconfirmed && Object.freeze({
      sessionId: snapshot.sessionId, queueId: snapshot.queueId,
      clientRequestId: unconfirmed.clientRequestId, expectedRevision: unconfirmed.expectedRevision,
      sending: Object.freeze([...unconfirmed.sending]),
    }),
  });
  const listeners = new Set<() => void>();
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function publish(patch: Partial<FollowupQueueState>) {
    state = Object.freeze({ ...state, ...patch });
    listeners.forEach((listen) => listen());
  }
  function newest(source: FollowupQueueSnapshot) {
    const current = state.snapshot, next = copySnapshot(source);
    if (!sameQueue(current, next)) throw new TypeError("Wrong follow-up queue");
    if (next.revision !== current.revision) return next.revision > current.revision ? next : current;
    if (current.complete === next.complete) {
      if (JSON.stringify(current) === JSON.stringify(next)) return current;
    } else if (current.paused === next.paused) {
      // A partial push can race the full receipt. Validate all already visible
      // rows in order and always keep the full snapshot, whichever arrived first.
      const full = current.complete ? current : next;
      const partial = current.complete ? next : current;
      let index = 0;
      for (const item of full.items) {
        const known = partial.items[index];
        if (known?.id === item.id && JSON.stringify(known) === JSON.stringify(item)) index++;
      }
      if (index === partial.items.length) return full;
    }
    throw new Error("Conflicting follow-up queue revision");
  }
  function settle(receipt: FollowupQueueReceipt) {
    const key = state.pending;
    if (disposed || !key || !sameQueue(state.snapshot, receipt) ||
        key.clientRequestId !== receipt.clientRequestId) return false;
    if (receipt.status === "unconfirmed") {
      clearTimeout(timer);
      publish({ status: "unconfirmed" });
      return true;
    }
    if (!["applied", "conflict", "rejected"].includes(receipt.status)) return false;
    const snapshot = newest(receipt.snapshot);
    if (receipt.status === "applied") {
      if (receipt.snapshot.revision <= key.expectedRevision) return false;
      const sent = new Set(key.sending);
      if (snapshot.items.some((i) => sent.has(i.id) && i.availability === "ready")) return false;
    }
    clearTimeout(timer);
    publish({
      snapshot, pending: undefined, status: receipt.status === "applied" ? "idle" : receipt.status,
      draft: receipt.status === "applied" ? undefined : state.draft,
    });
    return true;
  }
  function request(key: FollowupPending, invoke: () => Answer | Promise<Answer>) {
    const uncertain = () => {
      if (!disposed && state.pending === key) settle({ ...key, status: "unconfirmed" });
    };
    timer = setTimeout(uncertain, receiptTimeoutMs);
    publish({ status: "pending", pending: key });
    if (disposed || state.pending !== key) return;
    try {
      Promise.resolve(invoke()).then((receipt) => {
        if (!receipt || state.pending?.clientRequestId !== key.clientRequestId) return;
        if (state.pending !== key && receipt.status === "unconfirmed") return;
        if (!settle(receipt)) uncertain();
      }).catch(uncertain);
    } catch { uncertain(); }
  }
  function dispatch(intent: FollowupIntent, expectedRevision: number) {
    if (disposed || !submit || state.pending) return false;
    const { snapshot, draft } = state;
    if (expectedRevision !== snapshot.revision) {
      publish({ status: "conflict" });
      return false;
    }
    if (draft && (intent.type !== "edit" || intent.itemId !== draft.itemId ||
        draft.revision !== expectedRevision || intent.text !== draft.text)) return false;
    let clientRequestId: string;
    try {
      clientRequestId = createClientRequestId();
    } catch {
      publish({ status: "rejected" });
      return false;
    }
    const key = Object.freeze({ sessionId: snapshot.sessionId, queueId: snapshot.queueId,
      clientRequestId });
    const data = intent.type === "send" ? { ...intent, itemIds: Object.freeze([...intent.itemIds]) } : intent;
    const command = Object.freeze({ ...data, ...key, expectedRevision });
    if (planFollowupCommand(snapshot, command).status !== "ready") return false;
    const sending = command.type === "send" ? command.itemIds : Object.freeze([]);
    request(Object.freeze({ ...key, expectedRevision, sending }), () => submit(command));
    return true;
  }
  return Object.freeze({
    writable: !!submit, canCheck: !!check,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    replace(source: FollowupQueueSnapshot) {
      if (disposed) return false;
      const snapshot = newest(source);
      if (snapshot === state.snapshot) return false;
      publish({ snapshot, status: !state.pending && state.draft ? "conflict" : state.status });
      return true;
    },
    dispatch, settle,
    check() {
      if (disposed || !check || state.status !== "unconfirmed" || !state.pending) return false;
      const key = Object.freeze({ ...state.pending });
      const { sessionId, queueId, clientRequestId } = key;
      request(key, () => check({ sessionId, queueId, clientRequestId }));
      return true;
    },
    edit(itemId: string, revision: number) {
      const { snapshot } = state;
      const item = snapshot.items.find((row) => row.id === itemId);
      if (disposed || !submit || state.pending || state.draft || revision !== snapshot.revision ||
          !snapshot.complete || !item || item.availability !== "ready") return false;
      publish({ status: "idle", draft: Object.freeze({ itemId, revision, text: item.text }) });
      return true;
    },
    changeDraft(text: string) {
      if (!disposed && state.draft && !state.pending)
        publish({ draft: Object.freeze({ ...state.draft, text }) });
    },
    cancelEdit() {
      if (!disposed && state.draft && !state.pending) publish({ draft: undefined, status: "idle" });
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      listeners.clear();
    },
  });
}

export type FollowupQueueController = ReturnType<typeof createFollowupQueue>;
