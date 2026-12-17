import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";

// Hold upstream completion until the consumer has gone away, so that
// disconnect, duplicate delivery and cancellation have deterministic ordering.
export async function exerciseDisconnect(env, synthetic) {
  const gates = Array.from({ length: 2 }, () => Promise.withResolvers());
  let calls = 0;
  const upstream = createServer(async (req, res) => {
    const n = calls++;
    req.resume();
    if (!gates[n]) return res.writeHead(400).end();
    await gates[n].promise;
    if (!res.destroyed) {
      const reply = synthetic(env.KERNEL_MODEL, "result-" + n);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(await reply.text());
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const child = spawn(
    process.execPath,
    [resolve(import.meta.dirname, "../../examples/starter/server.mjs")],
    {
      cwd: env.HOME,
      env: {
        ...env,
        PORT: "0",
        DSH_OPENAI_BASE_URL:
          "http://127.0.0.1:" + upstream.address().port + "/v1",
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const signal = AbortSignal.timeout(35000);
  try {
    const [line] = await once(child.stdout, "data", { signal });
    const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(origin);
    const state = async () =>
      (await fetch(origin + "/state", { signal })).json();
    const post = (path, data) =>
      fetch(origin + path, {
        method: "POST",
        signal,
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(data),
      });
    const until = async (done) => {
      for (;;) {
        const view = await state();
        if (done(view)) return view.single;
        await sleep(40, undefined, { signal });
      }
    };
    const start = async (n) => {
      const { sessionId, revision } = (await state()).single;
      const body = {
        sessionId,
        revision,
        input: "test-" + n,
        request: randomUUID(),
      };
      const reply = await post("/run", body);
      assert.equal(reply.status, 200);
      const reader = reply.body.getReader();
      assert.equal((await reader.read()).done, false);
      await until(() => calls >= n + 1);
      await reader.cancel();
      const view = await state();
      assert.equal(view.busy, true);
      assert.equal(view.single.activeRequest, body.request);
      assert.equal((await post("/run", body)).status, 409);
      return body;
    };
    const first = await start(0);
    gates[0].resolve();
    const saved = await until((view) => !view.busy);
    assert.equal(saved.turns[0].answer, "result-0");
    assert.equal((await post("/run", first)).status, 409);
    const second = await start(1);
    assert.equal((await post("/stop", { request: first.request })).status, 409);
    assert.equal(
      (await post("/stop", { request: second.request })).status,
      200,
    );
    gates[1].resolve();
    const stopped = await until((view) => !view.busy);
    assert.equal(stopped.turns.length, 2);
    assert.equal(stopped.turns[1].status, "cancelled");
    assert.equal(stopped.turns[1].answer, null);
    assert.equal(stopped.activeRequest, null);
    assert.equal(calls, 2);
    console.log(
      "PASS HTTP disconnect, duplicate suppression, scoped stop, late answer discarded",
    );
  } finally {
    for (const gate of gates) gate.resolve();
    upstream.closeAllConnections();
    upstream.close();
    if (child.exitCode === null && !child.signalCode) {
      const ended = once(child, "exit");
      child.kill();
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await ended;
      clearTimeout(timer);
    }
  }
}
