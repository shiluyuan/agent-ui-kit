// The diagnostic bus is public. Do not retain the supplied object or stringify its payload.
const types = new Set(
  `
  run.started run.status message.delta message.completed reasoning.delta reasoning.completed
  tool.input.delta tool.input.ready tool.started tool.progress tool.completed interaction.requested
  interaction.answered approval.requested approval.resolved interaction.expired approval.expired
  activity.snapshot activity.delta usage.observed task.linked task.updated artifact.saved
  extension.published message.snapshot run.diagnostic delegation.observed input.receipt
  diff.updated terminal.output run.capabilities run.options
`
    .trim()
    .split(/\s+/),
);
const finished = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
  "ended",
]);
const statuses = new Set([
  ...finished,
  "queued",
  "running",
  "waiting_input",
  "waiting_approval",
  "waiting_children",
  "paused",
]);
const roles = new Set(["user", "assistant", "system"]);
const sources = new Set(["live", "history", "replay"]);
const identifier = (id) =>
  typeof id === "string" && id.length <= 512 && /\S/.test(id);
const field = (object, key) =>
  object && Object.getOwnPropertyDescriptor(object, key)?.value;

function read(detail) {
  const type = field(detail, "type");
  const session = field(detail, "sessionId");
  const run = field(detail, "runId");
  const sequence = field(detail, "sequence");
  if (
    !types.has(type) ||
    !identifier(session) ||
    (run != null && !identifier(run)) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1
  )
    return;
  const data = field(detail, "data");
  const role = field(detail, "role") ?? field(data, "role");
  const status = field(detail, "status") ?? field(data, "status");
  const source = field(detail, "source") ?? "live";
  if (!sources.has(source)) return;
  const time = field(detail, "createdAt");
  const at =
    typeof time === "string" &&
    time.length <= 40 &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(time)
      ? Date.parse(time)
      : NaN;
  return {
    session,
    run,
    type,
    sequence,
    source,
    at: Number.isFinite(at) ? at : null,
    role: type.startsWith("message.") && roles.has(role) ? role : null,
    status: type === "run.status" && statuses.has(status) ? status : null,
  };
}

export function createTrace(limit = 1000) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new RangeError("Invalid trace limit");
  const entries = [];
  const sessions = new Map();
  const runs = new Map();
  let n = 0,
    sessionCount = 0,
    runCount = 0;
  function alias(map, id, prefix) {
    if (!map.has(id))
      map.set(id, {
        name: prefix + (map === sessions ? ++sessionCount : ++runCount),
        refs: 0,
      });
    const item = map.get(id);
    item.refs++;
    return item.name;
  }
  function release(map, id) {
    if (id != null && !--map.get(id).refs) map.delete(id);
  }
  return {
    record(detail, received = Date.now()) {
      let meta;
      try {
        meta = read(detail);
      } catch {
        // An untrusted Proxy may reject property inspection.
        return false;
      }
      if (!meta) return false;
      const { session: sessionId, run: runId, ...safe } = meta;
      const session = alias(sessions, sessionId, "S");
      const key = runId == null ? null : session + "/" + runId;
      const run = key == null ? null : alias(runs, key, "R");
      const delay =
        safe.source === "live" && safe.at != null && received >= safe.at
          ? received - safe.at
          : null;
      const row = Object.freeze({
        ...safe,
        n: ++n,
        session,
        run,
        received,
        delay,
      });
      entries.push({ sessionId, key, row });
      if (entries.length > limit) {
        const old = entries.shift();
        release(sessions, old.sessionId);
        release(runs, old.key);
      }
      return true;
    },
    snapshot() {
      return {
        events: entries.map(({ row }) => row),
        omitted: n - entries.length,
      };
    },
    clear() {
      entries.length = n = sessionCount = runCount = 0;
      sessions.clear();
      runs.clear();
    },
  };
}

// Recompute against the selected prefix. Stepping backwards must hide later metrics too.
export function inspect(events) {
  const seen = new Map();
  const runs = new Map();
  const delays = [];
  let duplicates = 0,
    conflicts = 0,
    latest;
  const rows = events.map((row) => {
    const { session, sequence, run, type, role, status, delay } = row;
    const key = session + "/" + sequence;
    const prev = seen.get(key);
    if (prev) {
      const conflict =
        prev.run !== run ||
        prev.type !== type ||
        prev.role !== role ||
        prev.status !== status;
      if (conflict) conflicts++;
      else duplicates++;
      return { ...row, mark: conflict ? "conflict" : "duplicate" };
    }
    seen.set(key, row);
    if (delay != null) delays.push(delay);
    if (run) {
      if (!runs.has(run)) runs.set(run, { run, session });
      latest = runs.get(run);
      if (type === "run.started") latest.start ??= row;
      if (
        role === "assistant" &&
        (type === "message.delta" || type === "message.completed")
      )
        latest.first ??= row;
      if (type === "run.status" && finished.has(status)) latest.end ??= row;
    }
    return row;
  });
  delays.sort((a, b) => a - b);
  function elapsed(end) {
    const start = latest?.start;
    if (!start || !end) return null;
    const value =
      start.at != null && end.at != null
        ? end.at - start.at
        : start.source === "live" && end.source === "live"
          ? end.received - start.received
          : -1;
    return value >= 0 ? value : null;
  }
  return {
    rows,
    metrics: {
      run: latest?.run ?? null,
      session: latest?.session ?? null,
      firstMs: elapsed(latest?.first),
      durationMs: elapsed(latest?.end),
      delayP95Ms: delays[Math.ceil(delays.length * 0.95) - 1] ?? null,
      unique: seen.size,
      duplicates,
      conflicts,
    },
  };
}

export function exportTrace({ rows, metrics }, omitted) {
  return {
    version: 1,
    omitted,
    metrics,
    events: rows.map((row) => ({
      session: row.session,
      run: row.run,
      sequence: row.sequence,
      type: row.type,
      role: row.role,
      status: row.status,
      source: row.source,
      mark: row.mark,
      receivedOffsetMs: row.received - rows[0].received,
      delayMs: row.delay,
    })),
  };
}
