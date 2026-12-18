import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import { createProvider, model, question, dataset } from "./model.mjs";

const dateOk = (d) =>
  typeof d === "string" &&
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
export async function serveSolo({ key, port = 0 } = {}) {
  const { openAgentTurns, TurnConflict, createAgentPipeline } = await (process
    .env.AGENT_HOST_DIR
    ? import(pathToFileURL(resolve(process.env.AGENT_HOST_DIR, "index.mjs")))
    : import("@shiluyuan/agent-host"));
  const base = import.meta.dirname,
    read = (name) => readFile(resolve(base, name), "utf8");
  const bundle = await build({
    entryPoints: [resolve(base, "app.js")],
    platform: "browser",
    format: "iife",
    minify: true,
    bundle: true,
    write: false,
  });
  const nonce = randomUUID(),
    assets = new Map([
      [
        "/",
        ["text/html", (await read("index.html")).replace("__TOKEN__", nonce)],
      ],
      [
        "/solo.css",
        [
          "text/css",
          (await read("../../dist/styles.css")) +
            "\n" +
            (await read("solo.css")),
        ],
      ],
      ["/app.js", ["text/javascript", bundle.outputFiles[0].text]],
    ]);
  const scope = {
    ownerId: "local",
    agentId: "solo",
    provider: key ? model : "fixture",
    threadId: randomUUID(),
  };
  const provider = createProvider({ key, session: scope.threadId });
  const invoke = createAgentPipeline({
    authorize: (ctx) =>
      ctx.threadId === scope.threadId &&
      ctx.ownerId === scope.ownerId &&
      ctx.provider === scope.provider,
  });
  const store = openAgentTurns({
    filename: ":memory:",
    key: randomBytes(32),
    authorize: (s, op, j) =>
      s.ownerId === scope.ownerId && (!j || j.name === "select_period"),
    validate: (j, reply) => {
      if (j.name !== "select_period" || typeof reply.content !== "string")
        return false;
      const d = JSON.parse(reply.content);
      return (
        dateOk(d.date) && JSON.stringify(d) === JSON.stringify(dataset(d.date))
      );
    },
    validateState: (v) => dateOk(v?.date) && Object.keys(v).length === 1,
  });
  store.saveState(scope, 0, { date: "2026-06-01" });
  let events = [],
    first,
    finished = false,
    working = false,
    result,
    started = false;
  const capabilities = {
    tools: { supported: true, clientProvided: true },
    state: { snapshots: true },
    reasoning: { supported: false },
  };
  function view() {
    return {
      question,
      model: scope.provider,
      capabilities,
      events,
      finished,
      state: store.loadState(scope),
      result,
      pending: first && !finished ? store.pending(scope, "one").pending : [],
    };
  }
  function append(drafts) {
    for (const draft of drafts)
      events.push({
        ...draft,
        id: "e" + (events.length + 1),
        sequence: events.length + 1,
        createdAt: new Date().toISOString(),
        version: 1,
        sessionId: "demo",
      });
  }
  async function dispatch(op, body) {
    if (op === "view") return view();
    if (working) throw new TurnConflict("Busy");
    if (op === "state" && finished) throw new TurnConflict("Already complete");
    if (op === "state") return store.saveState(scope, body.version, body.value);
    if (op === "start") {
      if (first) return view();
      if (started) throw new TurnConflict("Start already sent");
      started = true;
      working = true;
      try {
        const turn = await invoke(scope, "one", () =>
          provider.start(scope.threadId, "one"),
        );
        const drafts = projectAgUiRun(turn.events, { requestRunId: "one" });
        const data = store.record(scope, turn);
        first = data.pending[0];
        append(drafts);
        return view();
      } finally {
        working = false;
      }
    }
    if (op !== "answer" || !first) throw Error("Invalid action");
    if (finished) return view();
    if (body.version !== store.loadState(scope).version)
      throw new TurnConflict("Refresh the state");
    working = true;
    try {
      const date = store.loadState(scope).value.date;
      if (
        body.id !== first.id ||
        !(
          body.status === "cancelled" ||
          (body.status === "resolved" && body.date === date)
        )
      )
        throw Error("Invalid response");
      const base = { id: first.id, kind: "tool", status: body.status };
      const response =
        body.status === "cancelled"
          ? base
          : {
              ...base,
              claim: store.claim(scope, "one", first.id).claim,
              content: JSON.stringify(dataset(date)),
            };
      store.answer(scope, "one", response);
      const reservation = store.prepare(scope, "one", "two", body.version);
      if (!reservation.fresh) throw new TurnConflict("Already continued");
      append([
        {
          runId: "one",
          type: "tool.completed",
          data: {
            callId: first.id,
            status: body.status === "resolved" ? "succeeded" : "cancelled",
            ...(response.content
              ? { output: JSON.parse(response.content) }
              : {}),
          },
        },
      ]);
      const next = await invoke(scope, "two", () =>
        provider.finish(reservation.input),
      );
      const drafts = projectAgUiRun(next.events, { requestRunId: "two" });
      store.record(scope, next);
      append(drafts);
      finished = true;
      result = response.content ? JSON.parse(response.content) : null;
      return view();
    } finally {
      working = false;
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    if (req.headers.host !== "127.0.0.1:" + server.address().port) {
      res.writeHead(403);
      res.end();
      return;
    }
    const asset = assets.get(req.url);
    if (req.method === "GET" && asset) {
      res.writeHead(200, { "Content-Type": asset[0] + "; charset=utf-8" });
      res.end(asset[1]);
      return;
    }
    if (
      req.method !== "POST" ||
      req.headers["x-demo-token"] !== nonce ||
      (req.headers.origin &&
        req.headers.origin !== "http://" + req.headers.host)
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    res.setHeader("Content-Type", "application/json");
    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4096) throw Error("Size");
      }
      res.end(
        JSON.stringify(await dispatch(req.url.slice(1), JSON.parse(body))),
      );
    } catch (error) {
      res.statusCode = error instanceof TurnConflict ? 409 : 400;
      const code =
        error instanceof TurnConflict
          ? "状态已变更，请刷新后重试"
          : /^OpenCode HTTP \d{3}$/.test(error.message)
            ? error.message
            : "操作未完成，请检查输入或重启演练";
      res.end(JSON.stringify({ error: code }));
    }
  });
  server.once("close", () => store.close());
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(port, "127.0.0.1", ok),
  );
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const live = process.argv.includes("--live");
  if (live && !process.env.ARK_MODEL_API_KEY)
    throw Error("Missing ARK_MODEL_API_KEY");
  console.log(
    (await serveSolo({ key: live ? process.env.ARK_MODEL_API_KEY : undefined }))
      .url,
  );
}
