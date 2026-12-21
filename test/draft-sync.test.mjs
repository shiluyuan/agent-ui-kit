import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createDraftSync } from "@shiluyuan/agent-ui-kit/core";

const http = status => Object.assign(new Error("network status"), { status });
const base = { revision: 0, scope: "private" };
const server = () => {
  let row = { ...base, draft: null }, id = 0, reads = 0;
  const writes = [];
  function apply(draft) {
    row = { revision: row.revision + 1, scope: row.scope, draft };
    return row;
  }
  function client(options = {}) {
    return createDraftSync({
      key: () => String(++id),
      read: async () => { reads++; return row; },
      write: async request => {
        writes.push(request);
        if (request.scope !== row.scope || request.expectedRevision !== row.revision)
          throw http(409);
        return apply(request.draft);
      },
      delayMs: 10_000, retryMs: [],
      ...options,
    });
  }
  return { client, apply, writes, get row() { return row; }, get reads() { return reads; } };
};

test("one writer per scope, fast edits coalesce, discard waits for the write in flight", async () => {
  const s = server(), entered = Promise.withResolvers(), ready = Promise.withResolvers();
  let concurrency = 0;
  const client = s.client({ write: async request => {
    assert.equal(++concurrency, 1);
    s.writes.push(request);
    entered.resolve();
    await ready.promise;
    concurrency--;
    return s.apply(request.draft);
  } });
  await client.start();
  for (let i = 0; i < 100; i++) client.edit(i);
  const one = client.flush();
  await entered.promise;
  assert.equal(client.getState().status, "saving");
  client.edit(100);
  client.edit(null);
  const two = client.flush();
  ready.resolve();
  assert.deepEqual(await Promise.all([one, two]), [true, true]);
  assert.deepEqual(s.writes.map(w => [w.clientInputId, w.expectedRevision, w.draft]),
    [["1", 0, 99], ["2", 1, null]]);
  assert.equal(client.getState().dirty, false);
  assert.equal(s.row.draft, null);
  await client.refresh(2);
  assert.equal(s.reads, 1);
});

test("lost receipt after a successful write recovers by GET only across reload", async () => {
  const s = server();
  let checkpoint;
  const client = s.client({
    onChange(state) { if (state.status === "saving") checkpoint = structuredClone(state); },
    write: async request => {
      assert.deepEqual(checkpoint.pending, request);
      s.apply(request.draft);
      throw new TypeError("disconnected");
    },
  });
  await client.start();
  client.edit({ version: 1, changes: [["A1", "示例"]] });
  assert.equal(await client.flush(), false);
  client.dispose();
  const restored = s.client({ equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  await restored.start(checkpoint);
  assert.equal(restored.getState().status, "synced");
  assert.equal(restored.getState().pending, undefined);
  assert.equal(s.writes.length, 0);
  assert.equal(s.row.revision, 1);
});

test("disconnect before commit retries exactly one unchanged key, then flushes newer edits", async () => {
  const s = server();
  const client = s.client({
    write: async r => {
      s.writes.push(r);
      if (s.writes.length === 1) throw new TypeError();
      return s.apply(r.draft);
    },
  });
  await client.start();
  client.edit("first");
  assert.equal(await client.flush(), false);
  client.edit("next");
  assert.equal(await client.flush(), true);
  assert.deepEqual(s.writes[0], s.writes[1]);
  assert.deepEqual(s.writes[2], { scope: base.scope, expectedRevision: 1, draft: "next", clientInputId: "2" });
  assert.equal(s.row.draft, "next");
});

test("two devices resolve against a reviewed revision only, never stale content", async () => {
  const s = server(), a = s.client(), b = s.client();
  await Promise.all([a.start(), b.start()]);
  a.edit("one"); b.edit("two");
  assert(await a.flush());
  assert.equal(await b.flush(), false);
  const conflict = b.getState();
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.remote.draft, "one");
  assert.equal(conflict.draft, "two");
  a.edit("newer"); await a.flush();
  await b.refresh(s.row.revision);
  b.resolve("local", conflict.remote);
  assert.equal(await b.flush(), false);
  assert.equal(s.row.draft, "newer");
  b.resolve("local", b.getState().remote);
  assert(await b.flush());
  assert.equal(s.row.draft, "two");
  a.edit("three"); await a.refresh();
  a.resolve("remote");
  assert.equal(a.getState().draft, "two");
  assert.equal(s.row.revision, 3);
});

test("an expired or discarded cloud draft cannot silently reappear", async () => {
  const s = server();
  const saved = s.apply("old");
  s.apply(null);
  for (const local of [{ draft: "old", base: saved }, { draft: "old" }]) {
    const client = s.client();
    await client.start(local);
    assert.equal(client.getState().status, "conflict");
    assert.equal(client.getState().remote.draft, null);
    client.resolve("remote");
    assert.equal(client.getState().draft, null);
  }
  assert.equal(s.writes.length, 0);
});

test("offline mirror adopts a newer revision, offline edits need explicit conflict resolution", async () => {
  const s = server(), saved = s.apply("mirror");
  const local = { draft: saved.draft, base: saved, synced: true };
  const device = s.client({ online: false });
  await device.start(local);
  assert.equal(device.getState().draft, "mirror");
  assert.equal(device.getState().synced, true);
  s.apply("other");
  device.setOnline(true);
  assert(await device.flush());
  assert.equal(device.getState().draft, "other");
  device.setOnline(false);
  device.edit("local");
  s.apply("new");
  assert.equal(await device.flush(), false);
  device.setOnline(true);
  assert.equal(await device.flush(), false);
  assert.equal(device.getState().status, "conflict");
  assert.equal(s.writes.length, 0);
});

test("access revocation clears cached server data and never retries denied requests", async () => {
  for (const code of [401, 403, 404, 410]) {
    const s = server(), saved = s.apply("private");
    const client = s.client({ read: async () => { throw http(code); } });
    await client.start({ draft: saved.draft, base: saved, synced: true });
    assert.equal(client.getState().status, "denied");
    assert(!JSON.stringify(client.getState()).includes("private"));
    client.edit("local-only");
    assert.equal(await client.flush(), false);
    assert.equal(s.writes.length, 0);
  }
});

test("rejected payload is not replayed when the user corrects it", async () => {
  const s = server();
  const client = s.client({ write: async request => {
    if (request.draft === "too big") throw http(413);
    return s.apply(request.draft);
  } });
  await client.start();
  client.edit("too big");
  assert.equal(await client.flush(), false);
  client.edit("corrected");
  assert(await client.flush());
  assert.equal(s.row.draft, "corrected");
});

test("offline and online in one turn cannot create concurrent initial reads", async () => {
  const s = server(), client = s.client();
  const first = client.start();
  client.setOnline(false);
  client.setOnline(true);
  await first; await client.flush();
  assert.equal(s.reads, 1);
});

test("timed out host responses cannot replace the current editor or leak after disposal", async () => {
  const s = server(), blocked = Promise.withResolvers();
  let calls = 0;
  const client = s.client({ timeoutMs: 20, read: async () => ++calls === 1 ? blocked.promise : s.row });
  await client.start();
  assert.equal(client.getState().status, "error");
  await client.refresh();
  assert.equal(client.getState().status, "synced");
  blocked.resolve({ ...base, draft: "stale" });
  await delay(1);
  assert.equal(client.getState().draft, null);
  client.edit("abandoned");
  client.dispose();
  assert.equal(client.getState().draft, null);
  assert.equal(await client.flush(), false);
  assert.equal(s.writes.length, 0);
});

test("server retry delay survives offline/online and manual flush", async () => {
  const s = server(), success = Promise.withResolvers();
  let calls = 0;
  const client = s.client({
    retryMs: [2],
    read: async () => {
      if (++calls === 1) throw Object.assign(http(429), { retryAfterMs: 70 });
      success.resolve();
      return s.row;
    },
  });
  await client.start();
  client.setOnline(false);
  client.setOnline(true);
  assert.equal(await client.flush(), false);
  assert.equal(calls, 1);
  await success.promise;
  await client.flush();
  assert.equal(calls, 2);
});

test("validation rejects missing revisions, mixed persisted scopes and invalid receipts", async () => {
  const s = server();
  assert.throws(() => s.client({ timeoutMs: -1 }), RangeError);
  await assert.rejects(s.client().start({ draft: "bad", base: {} }), TypeError);
  await assert.rejects(s.client().start({
    draft: "bad", base,
    pending: { expectedRevision: 0, scope: "another", draft: "bad", clientInputId: "1" },
  }), TypeError);
  const bad = s.client({ write: async () => ({ ...base, revision: 2 }) });
  await bad.start();
  bad.edit("kept");
  assert.equal(await bad.flush(), false);
  assert.equal(bad.getState().draft, "kept");
  assert.equal(bad.getState().pending.clientInputId, "1");
});

test("a final subscriber can immediately edit and flush without losing the new write", async () => {
  const s = server();
  let second;
  const client = s.client({ onChange: state => {
    if (state.status === "synced" && state.draft === "one") {
      client.edit("two");
      second = client.flush();
    }
  } });
  await client.start();
  client.edit("one");
  await client.flush();
  assert(await second);
  assert.deepEqual(s.writes.map(w => w.draft), ["one", "two"]);
});

test("reopening access after a denial requires review even when the server clock stayed unchanged", async () => {
  const s = server();
  let allowed = false;
  const client = s.client({ write: async request => {
    if (!allowed) throw http(403);
    return s.apply(request.draft);
  } });
  await client.start();
  client.edit("await review");
  assert.equal(await client.flush(), false);
  assert.equal(client.getState().status, "denied");
  allowed = true;
  await client.refresh();
  assert.equal(client.getState().status, "conflict");
  assert.equal(s.row.revision, 0);
  client.resolve("local", client.getState().remote);
  assert(await client.flush());
  assert.equal(s.row.revision, 1);
});

test("SSE invalidations during a POST reconcile once, then protect a newer local edit", async () => {
  const s = server(), ready = Promise.withResolvers(), started = Promise.withResolvers();
  const client = s.client({ write: async request => {
    const ack = s.apply(request.draft);
    started.resolve();
    await ready.promise;
    return ack;
  } });
  await client.start();
  client.edit("first");
  const writing = client.flush();
  await started.promise;
  client.edit("second");
  s.apply("other device");
  const updates = Array.from({ length: 100 }, () => client.refresh(2));
  ready.resolve();
  await Promise.all(updates);
  assert.equal(await writing, false);
  assert.equal(s.reads, 2);
  assert.equal(client.getState().status, "conflict");
  assert.equal(client.getState().remote.draft, "other device");
  assert.equal(client.getState().draft, "second");
});

test("automatic retries are bounded even when GET succeeds but the write never does", async () => {
  const s = server();
  let failures = 0;
  const exhausted = Promise.withResolvers();
  const client = s.client({
    delayMs: 1,
    retryMs: [2, 3],
    write: async change => { s.writes.push(change); throw http(503); },
    onChange(state) {
      if (state.status === "error" && ++failures === 3) exhausted.resolve();
    },
  });
  await client.start();
  client.edit("recover me");
  await exhausted.promise;
  await delay(15);
  assert.equal(s.writes.length, 3);
  assert.equal(new Set(s.writes.map(w => w.clientInputId)).size, 1);
  client.dispose();
});
