import { createParser } from "eventsource-parser";
import {
  createAgUiAdapter,
  projectAgUiRun,
  type AgUiOptions,
} from "./ag-ui.js";
import type { DraftEvent } from "../core/types.js";

type JsonRecord = Record<string, unknown>;
type Interrupt = {
  id: string;
  expiresAt?: string;
  responseSchema?: JsonRecord;
};
type History = { id: string; role: string; [k: string]: unknown };
export type ResumeAnswer = {
  interruptId: string;
  status: "resolved" | "cancelled";
  payload?: unknown;
  metadata?: JsonRecord;
};
export interface AgUiContinuation {
  threadId: string;
  runId: string;
  state: unknown;
  messages: readonly History[];
  interrupts: readonly Interrupt[];
}
const id = (s: unknown): string => {
  if (typeof s !== "string" || !s.trim() || s.length > 512)
    throw Error("Invalid AG-UI identity");
  return s;
};
/** Use only on the authorized host. Preserve the producer's actual conversation
 * snapshot, never rebuild model input from display rows. */
export function resumeAgUiRun(
  previous: AgUiContinuation,
  nextRunId: string,
  answers: readonly ResumeAnswer[],
  options: {
    now?: number;
    validate?: (schema: JsonRecord, payload: unknown) => boolean;
  } = {},
) {
  const now = options.now ?? Date.now();
  const open = new Map(previous.interrupts.map((i) => [id(i.id), i]));
  if (
    !Number.isFinite(now) ||
    id(previous.runId) === id(nextRunId) ||
    !open.size ||
    open.size !== previous.interrupts.length ||
    answers.length !== open.size
  )
    throw Error("Invalid resume scope or coverage");
  for (const answer of answers) {
    const item = open.get(id(answer.interruptId));
    if (!item || !["resolved", "cancelled"].includes(answer.status))
      throw Error("Unknown or repeated interrupt");
    if (answer.status === "resolved") {
      if (item.expiresAt !== undefined && !(Date.parse(item.expiresAt) > now))
        throw Error("Expired interrupt");
      if (
        item.responseSchema &&
        options.validate?.(item.responseSchema, answer.payload) !== true
      )
        throw Error("Response schema not validated");
    } else if (answer.payload !== undefined)
      throw Error("Abandonment cannot authorize an action");
    open.delete(item.id);
  }
  return structuredClone({
    protocolVersion: "1.0",
    threadId: id(previous.threadId),
    runId: nextRunId,
    messages: previous.messages,
    state: previous.state,
    resume: answers,
  });
}

/** Host delivery envelope, NOT part of the AG-UI wire schema. Cursor 1 is
 * RUN_STARTED. Every state delta declares its exact baseline. */
export interface AgUiDelivery {
  threadId: string;
  runId: string;
  sequence: number;
  event: JsonRecord;
  baseVersion?: number;
  stateVersion?: number;
}
export interface AgUiReceipt {
  threadId: string;
  runId: string;
  through: number;
  stateVersion: number;
  replace?: boolean;
  state: unknown;
  messageSnapshot?: readonly History[];
  interrupts: readonly Interrupt[];
  pendingToolCallIds: readonly string[];
  closed: boolean;
  drafts: DraftEvent[];
}
export class AgUiConflict extends Error {}
type ReceiverOptions = Pick<
  AgUiOptions,
  "publicSummaries" | "steps" | "activity" | "extension" | "interrupt"
> & {
  threadId: string;
  runId: string;
  initialState?: unknown;
  initialVersion?: number;
  maxEvents?: number;
  validate?: (event: JsonRecord) => boolean;
};
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical((v as JsonRecord)[k]))
        .join(",") +
      "}"
    );
  if (v === undefined) return "undefined";
  return JSON.stringify(v);
}
/** Mapping callbacks must be pure: a verified prefix may be replayed.
 * Keep the input journal on the trusted host, never in browser preferences. */
export function createAgUiReceiver(options: ReceiverOptions) {
  const threadId = id(options.threadId),
    runId = id(options.runId),
    max = options.maxEvents ?? 50000;
  if (
    !Number.isSafeInteger(max) ||
    max < 1 ||
    max > 1000000 ||
    !Number.isSafeInteger(options.initialVersion ?? 0) ||
    (options.initialVersion ?? 0) < 0
  )
    throw RangeError("Invalid receiver bounds");
  const initial = structuredClone(options.initialState);
  function lane() {
    let messageSnapshot: readonly History[] | undefined,
      interrupts: readonly Interrupt[] = [];
    let state = structuredClone(initial),
      closed = false,
      version = options.initialVersion ?? 0;
    const journal: AgUiDelivery[] = [],
      drafts: DraftEvent[] = [];
    const completed = new Set<string>(),
      reopened = new Set<string>();
    const adapt = createAgUiAdapter({
      publicSummaries: options.publicSummaries,
      steps: options.steps,
      activity: options.activity,
      extension: options.extension,
      interrupt: options.interrupt,
      initialState: () => initial,
      onState: (value) => {
        state = value;
      },
      onMessages: (rows) => {
        messageSnapshot = rows;
      },
    });
    const read = (from = 0): AgUiReceipt =>
      structuredClone({
        threadId,
        runId,
        through: journal.length,
        stateVersion: version,
        state,
        messageSnapshot,
        interrupts,
        pendingToolCallIds: (() => {
          const last = drafts.at(-1);
          return last?.type === "run.status"
            ? (last.data.pendingToolCallIds ?? [])
            : [];
        })(),
        closed,
        drafts: drafts.slice(from),
      });
    function append(packet: AgUiDelivery) {
      const { event, sequence } = packet;
      if (
        packet.runId !== runId ||
        packet.threadId !== threadId ||
        !Number.isSafeInteger(sequence) ||
        sequence < 1
      )
        throw Error("Foreign or invalid AG-UI envelope");
      if (sequence <= journal.length) {
        if (canonical(packet) !== canonical(journal[sequence - 1]))
          throw new AgUiConflict("Conflicting sequence");
        return false;
      }
      if (sequence !== journal.length + 1)
        throw new AgUiConflict("Sequence gap");
      if (closed || sequence > max) throw Error("Closed run or replay limit");
      const type = event.type;
      if (
        (sequence === 1) !== (type === "RUN_STARTED") ||
        (event.threadId !== undefined && event.threadId !== threadId) ||
        (event.runId !== undefined && event.runId !== runId) ||
        ((type === "RUN_STARTED" || type === "RUN_FINISHED") &&
          (event.threadId !== threadId || event.runId !== runId))
      )
        throw Error("Invalid AG-UI run binding");
      if (options.validate && !options.validate(event))
        throw Error("Invalid AG-UI frame");
      const updates = type === "STATE_DELTA" || type === "STATE_SNAPSHOT";
      if (
        updates &&
        (!Number.isSafeInteger(packet.stateVersion) ||
          packet.stateVersion! <= version ||
          (type === "STATE_DELTA" &&
            (packet.baseVersion !== version ||
              packet.stateVersion !== version + 1)))
      )
        throw new AgUiConflict("State version conflict");
      const before = drafts.length;
      let replace = type === "MESSAGES_SNAPSHOT";
      try {
        const output = adapt(structuredClone(event));
        for (const d of output) {
          if (d.type !== "message.completed" && d.type !== "message.delta")
            continue;
          const key = JSON.stringify([d.runId, d.data.messageId]);
          if (completed.delete(key)) {
            replace = true;
            reopened.add(key);
          }
          if (d.type === "message.completed") {
            if (reopened.delete(key)) replace = true;
            completed.add(key);
          }
        }
        drafts.push(...output);
      } catch (err) {
        if (updates) throw new AgUiConflict("State update rejected");
        throw err;
      }
      if (
        type === "RUN_FINISHED" &&
        (event.outcome as JsonRecord | undefined)?.type === "interrupt"
      ) {
        const pending = (event.outcome as JsonRecord).interrupts;
        if (
          !Array.isArray(pending) ||
          !pending.length ||
          new Set(pending.map((i) => id(i.id))).size !== pending.length
        )
          throw Error("Malformed interrupts");
        interrupts = structuredClone(pending);
      }
      if (updates) version = packet.stateVersion!;
      closed = type === "RUN_FINISHED" || type === "RUN_ERROR";
      if (replace) {
        // The durable records are immutable, but a corrected public projection
        // must replace withdrawn text and merge reopened message IDs.
        const folded = projectAgUiRun(
          [...journal.map((row) => row.event), event],
          { ...options, initialState: () => initial, requestRunId: runId },
        );
        drafts.length = 0;
        for (const d of folded) drafts.push(d);
      }
      journal.push(structuredClone(packet));
      return replace ? { ...read(), replace: true } : read(before);
    }
    return {
      journal,
      append,
      read,
      get closed() {
        return closed;
      },
    };
  }
  let active = lane();
  function replay(rows: readonly AgUiDelivery[]) {
    const candidate = lane();
    for (const row of rows)
      if (!candidate.append(row))
        throw new AgUiConflict("Repeated checkpoint frame");
    return candidate;
  }
  return {
    get cursor() {
      return active.journal.length;
    },
    get closed() {
      return active.closed;
    },
    snapshot: () => active.read(),
    /** Internal delivery transaction. The publish callback must persist the
     * cursor and rows atomically, and never re-enter the same receiver. */
    async deliver(
      data: AgUiDelivery | readonly AgUiDelivery[],
      publish: (r: AgUiReceipt, kind: "append" | "replace") => unknown,
    ) {
      const before = active,
        offset = active.journal.length;
      try {
        if (Array.isArray(data)) await publish(this.restore(data), "replace");
        else {
          const receipt = this.accept(data as AgUiDelivery);
          if (receipt)
            await publish(receipt, receipt.replace ? "replace" : "append");
        }
      } catch (error) {
        active = replay(before.journal.slice(0, offset));
        throw error;
      }
    },
    accept(packet: AgUiDelivery) {
      try {
        return active.append(packet);
      } catch (error) {
        active = replay(active.journal);
        throw error;
      }
    },
    restore(rows: readonly AgUiDelivery[]) {
      if (rows.length < active.journal.length)
        throw new AgUiConflict("Stale checkpoint");
      for (let i = 0; i < active.journal.length; i++)
        if (canonical(rows[i]) !== canonical(active.journal[i]))
          throw new AgUiConflict("Checkpoint fork");
      const next = replay(rows);
      active = next;
      return active.read();
    },
  };
}
type Receiver = ReturnType<typeof createAgUiReceiver>;
const running = new WeakSet<Receiver>();
class Retry extends Error {}
/** Reattach to a read-only replay endpoint. Never retry the POST that ran the
 * agent or performed a tool action. Only the host may authorize a snapshot. */
export async function followAgUi(
  receiver: Receiver,
  opts: {
    connect: (after: number, signal: AbortSignal) => Promise<Response>;
    checkpoint: (signal: AbortSignal) => Promise<readonly AgUiDelivery[]>;
    publish: (
      view: AgUiReceipt,
      mode: "append" | "replace",
    ) => void | Promise<void>;
    signal?: AbortSignal;
    retries?: number;
    delayMs?: number;
  },
) {
  const signal = opts.signal ?? new AbortController().signal;
  const retries = opts.retries ?? 5,
    delay = opts.delayMs ?? 200;
  if (running.has(receiver)) throw Error("Subscription already active");
  if (
    !Number.isSafeInteger(retries) ||
    retries < 0 ||
    retries > 25 ||
    !Number.isFinite(delay) ||
    delay < 0
  )
    throw RangeError("Invalid retry limits");
  running.add(receiver);
  try {
    for (let attempt = 0; !receiver.closed; attempt++) {
      signal.throwIfAborted();
      let pending: unknown;
      try {
        let res: Response;
        try {
          res = await opts.connect(receiver.cursor, signal);
        } catch (e) {
          signal.throwIfAborted();
          if (e instanceof TypeError) throw new Retry();
          throw e;
        }
        signal.throwIfAborted();
        if (!res.ok) {
          await res.body?.cancel();
          if ([409, 410].includes(res.status))
            throw new AgUiConflict("Cursor expired");
          if ([408, 429, 500, 502, 503, 504].includes(res.status))
            throw new Retry();
          throw Error("AG-UI HTTP " + res.status);
        }
        if (
          !res.body ||
          res.headers.get("content-type")?.split(";")[0].trim() !==
            "text/event-stream"
        )
          throw Error("Expected SSE");
        const reader = res.body
          .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }))
          .getReader();
        const stop = () => {
          void reader.cancel().catch(() => {});
        };
        signal.addEventListener("abort", stop, { once: true });
        try {
          const batch: AgUiDelivery[] = [];
          const parser = createParser({
            maxBufferSize: 1048576,
            onEvent: (e) => {
              if (e.data.length > 1048576) throw Error("AG-UI frame too large");
              const row = JSON.parse(e.data);
              if (e.id !== undefined && e.id !== String(row.sequence))
                throw new AgUiConflict("SSE id mismatch");
              batch.push(row);
            },
            onError: (e) => {
              throw e;
            },
          });
          while (!receiver.closed) {
            let chunk;
            try {
              chunk = await reader.read();
            } catch {
              throw new Retry();
            }
            signal.throwIfAborted();
            if (chunk.done) throw new Retry("Truncated AG-UI stream");
            parser.feed(chunk.value);
            for (const packet of batch) {
              signal.throwIfAborted();
              await receiver.deliver(packet, opts.publish);
            }
            batch.length = 0;
          }
        } finally {
          signal.removeEventListener("abort", stop);
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      } catch (e) {
        pending = e;
      }
      signal.throwIfAborted();
      if (!pending) break;
      if (
        !(pending instanceof Retry || pending instanceof AgUiConflict) ||
        attempt >= retries
      )
        throw pending;
      if (pending instanceof AgUiConflict) {
        const checkpoint = await opts.checkpoint(signal);
        signal.throwIfAborted();
        await receiver.deliver(checkpoint, opts.publish);
        if (receiver.closed) break;
      }
      await new Promise<void>((resolve, reject) => {
        const stop = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(
          () => {
            signal.removeEventListener("abort", stop);
            resolve();
          },
          Math.min(10000, delay * 2 ** attempt),
        );
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
      });
    }
    return receiver.snapshot();
  } finally {
    running.delete(receiver);
  }
}
