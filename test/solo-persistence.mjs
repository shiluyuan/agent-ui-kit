// The same local user may save a display preference. Never persist the run here.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { serveSolo } from "../examples/solo/server.mjs";

const dir = await mkdtemp(join(tmpdir(), "solo-test-"));
async function session(fn) {
  const { server, url } = await serveSolo({
    preferencesPath: join(dir, "settings.sqlite"),
  });
  try {
    const html = await (await fetch(url)).text();
    const token = html.match(/name="demo" content="([^"]+)"/)[1];
    async function api(op, body = {}, status = 200) {
      const res = await fetch(url + "/" + op, {
        method: "POST",
        headers: { "X-Demo-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, status);
      return res.json();
    }
    await fn(api);
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
}
try {
  await session(async (api) => {
    const v = await api("view");
    assert.equal(v.persistent, true);
    const preference = { revision: 0, value: { presentation: "chart" } };
    await api("preferences", preference);
    await api("preferences", preference, 409);
    await api(
      "preferences",
      { revision: 1, value: { presentation: "table", unknown: 1 } },
      400,
    );
    const policy = { revision: v.catalog.revision, enabled: false };
    const disabled = await api("configure", policy);
    await api("configure", policy, 409);
    const active = await api("configure", {
      revision: disabled.catalog.revision,
      enabled: true,
    });
    await api("start", { revision: v.catalog.revision }, 400);
    const initial = await api("start", { revision: active.catalog.revision });
    assert.equal(initial.pending.length, 1);
    await api(
      "configure",
      { revision: active.catalog.revision, enabled: false },
      409,
    );
    await api("revise", { baseVersion: 1, text: "No document" }, 400);
    const reply = {
      id: initial.pending[0].id,
      status: "resolved",
      version: initial.state.version,
      revision: active.catalog.revision,
      date: initial.state.value.date,
    };
    const run = await api("answer", reply);
    const replay = await api("answer", reply);
    assert.equal(replay.events.length, run.events.length);
    assert.deepEqual(replay.history, run.history);
    const changes = await Promise.all(
      ["first", "second"].map((text) =>
        api("revise", { baseVersion: 1, text }),
      ),
    );
    assert.deepEqual(changes.map((r) => r.status).sort(), [
      "conflict",
      "saved",
    ]);
    assert.deepEqual(changes[0].history, changes[1].history);
  });
  await session(async (api) => {
    const view = await api("view");
    assert.deepEqual(view.preferences, {
      revision: 1,
      value: { presentation: "chart" },
    });
    assert.deepEqual(view.events, []);
    assert.deepEqual(view.history, []);
    await api("preferences", { revision: 1, value: {} });
  });
  await session(async (api) =>
    assert.deepEqual((await api("view")).preferences, {
      revision: 2,
      value: {},
    }),
  );
  console.log(
    "PASS policy versions, idempotent continuation, concurrent edits and local preferences across restarts",
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
