import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { reviseTextArtifact } from "@shiluyuan/agent-ui-kit/core";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import { createProvider, model, question, dataset } from "./model.mjs";

const dateOk = (d) =>
  typeof d === "string" &&
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
export async function serveSolo({
  key,
  port = 0,
  preferencesPath = ":memory:",
} = {}) {
  const {
    openAgentTurns,
    TurnConflict,
    createAgentPipeline,
    resolveCapabilities,
    requireCapabilities,
    openPreferenceStore,
    PreferenceConflict,
  } = await (process.env.AGENT_HOST_DIR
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
  const identity = { org: "solo", subject: scope.ownerId, scope: "user" };
  const preferences = openPreferenceStore({
    path: preferencesPath,
    validate: (v) =>
      Object.keys(v).length === 0 ||
      (Object.keys(v).length === 1 &&
        ["both", "table", "chart"].includes(v.presentation)),
  });
  const tool = { kind: "tool", id: "select_period" };
  const toolScope = {
    botId: scope.agentId,
    conversationId: scope.threadId,
    mode: "chat",
  };
  let enabled = true,
    generation = 1,
    history = [],
    waitingSince;
  const timings = { modelMs: [] };
  function catalog() {
    return resolveCapabilities({
      scope: toolScope,
      version: String(generation),
      items: [
        {
          ...tool,
          label: "选择统计日期",
          issues: enabled
            ? []
            : [
                {
                  state: "disabled",
                  code: "DISABLED",
                  message: "本次演练已停用此工具",
                },
              ],
        },
      ],
    });
  }
  function admit(revision) {
    requireCapabilities(catalog(), {
      scope: toolScope,
      revision,
      selected: [tool],
    });
  }
  async function timed(run, fn) {
    const start = performance.now();
    try {
      return await invoke(scope, run, fn);
    } finally {
      if (key) timings.modelMs.push(performance.now() - start);
    }
  }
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
  function view(inFlight=false) {
    return {
      question,
      model: scope.provider,
      capabilities,
      history,
      timings,
      working:inFlight,
      started,
      catalog: catalog(),
      preferences: preferences.read(identity),
      persistent: preferencesPath !== ":memory:",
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
    if (op === "view") return view(working);
    if (working) throw new TurnConflict("Busy");
    if (op === "configure") {
      if (
        started ||
        typeof body.enabled !== "boolean" ||
        body.revision !== catalog().revision
      )
        throw new TurnConflict("Policy changed");
      enabled = body.enabled;
      generation++;
      return view();
    }
    if (op === "preferences") {
      preferences.commit(identity, body.revision, { value: body.value });
      return view();
    }
    if (op === "revise") {
      if (!finished || !history.length) throw Error("No report");
      const receipt = reviseTextArtifact(history, body);
      if (receipt.history.length > 50) throw Error("Revision limit");
      history = receipt.history;
      return receipt;
    }
    if (op === "state" && finished) throw new TurnConflict("Already complete");
    if (op === "state") return store.saveState(scope, body.version, body.value);
    if (op === "start") {
      if (first) return view();
      if (started) throw new TurnConflict("Start already sent");
      admit(body.revision);
      started = true;
      working = true;
      try {
        const turn = await timed("one", () =>
          provider.start(scope.threadId, "one"),
        );
        const drafts = projectAgUiRun(turn.events, { requestRunId: "one" });
        const data = store.record(scope, turn);
        first = data.pending[0];
        waitingSince = performance.now();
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
      admit(body.revision);
      const toolStart = performance.now();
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
      timings.userWaitMs = toolStart - waitingSince;
      timings.toolMs = performance.now() - toolStart;
      const finish = () => provider.finish(reservation.input);
      const next = response.content
        ? await timed("two", finish)
        : await invoke(scope, "two", finish);
      const drafts = projectAgUiRun(next.events, { requestRunId: "two" });
      store.record(scope, next);
      append(drafts);
      finished = true;
      result = response.content ? JSON.parse(response.content) : null;
      if (result)
        history = [
          {
            version: 1,
            text:
              result.date +
              " 共受理 " +
              next.messages.at(-1).content +
              " 件工单。",
          },
        ];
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
        if (body.length > (req.url === "/revise" ? 200000 : 4096))
          throw Error("Size");
      }
      res.end(
        JSON.stringify(await dispatch(req.url.slice(1), JSON.parse(body))),
      );
    } catch (error) {
      res.statusCode =
        error instanceof TurnConflict || error instanceof PreferenceConflict
          ? 409
          : 400;
      const code =
        error instanceof TurnConflict
          ? "状态已变更，请刷新后重试"
          : /^OpenCode HTTP \d{3}$/.test(error.message)
            ? error.message
            : "操作未完成，请检查输入或重启演练";
      res.end(JSON.stringify({ error: code }));
    }
  });
  server.once("close", () => {
    store.close();
    preferences.close();
  });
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
    (
      await serveSolo({
        preferencesPath: process.env.SOLO_PREFERENCES,
        key: live ? process.env.ARK_MODEL_API_KEY : undefined,
      })
    ).url,
  );
}
