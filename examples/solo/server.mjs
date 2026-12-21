import { createServer } from "node:http";
import { readFile, mkdir, writeFile, stat } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { openWorkspace } from "./workspace.mjs";
import { createProvider, model, dataset } from "./model.mjs";

async function storage(directory) {
  if (!directory) return { filename: ":memory:", key: randomBytes(32) };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = resolve(directory, "workspace.key"),
    filename = resolve(directory, "workspace.sqlite");
  try {
    return { filename, key: await readFile(path) };
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    if (
      await stat(filename).then(
        () => true,
        (e) => {
          if (e.code !== "ENOENT") throw e;
          return false;
        },
      )
    )
      throw Error("Missing workspace key");
    const key = randomBytes(32);
    await writeFile(path, key, { flag: "wx", mode: 0o600 });
    return { filename, key };
  }
}
const dateOk = (d) =>
  typeof d === "string" &&
  /^20\d\d-\d\d-\d\d$/.test(d) &&
  Number.isFinite(Date.parse(d)) &&
  new Date(d).toISOString().slice(0, 10) === d;
export async function serveSolo({
  key,
  port = 0,
  directory,
  threadId = "main",
  now = Date.now,
  preferencesPath = directory
    ? resolve(directory, "preferences.sqlite")
    : ":memory:",
} = {}) {
  const host = await (process.env.AGENT_HOST_DIR
    ? import(pathToFileURL(resolve(process.env.AGENT_HOST_DIR, "index.mjs")))
    : import("@shiluyuan/agent-host"));
  const {
    TurnConflict,
    PreferenceConflict,
    openPreferenceStore,
    openAgentTurns,
    createAgentPipeline,
  } = host;
  const disk = await storage(directory);
  if (typeof threadId !== "string" || !threadId.trim() || threadId.length > 120)
    throw Error("Invalid thread");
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
    threadId: directory ? "session:" + threadId : randomUUID(),
  };
  const provider = createProvider({ key, session: randomUUID() });
  const invoke = createAgentPipeline({
    authorize: (ctx) =>
      ctx.threadId === scope.threadId &&
      ctx.ownerId === scope.ownerId &&
      ctx.provider === scope.provider,
  });
  const store = openAgentTurns({
    ...disk,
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
  const preferences = openPreferenceStore({
    path: preferencesPath,
    validate: (v) =>
      Object.keys(v).length === 0 ||
      (Object.keys(v).length === 1 &&
        ["both", "table", "chart"].includes(v.presentation)),
  });
  const dispatch = openWorkspace({
    host,
    scope,
    provider,
    store,
    preferences,
    preferencesPath,
    key,
    invoke,
    durable: !!directory,
    now,
  });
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
      req.setEncoding("utf8");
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
        error instanceof TurnConflict || error instanceof PreferenceConflict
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
        directory: process.env.SOLO_DIRECTORY,
        threadId: process.env.SOLO_THREAD,
        preferencesPath: process.env.SOLO_PREFERENCES,
        key: live ? process.env.ARK_MODEL_API_KEY : undefined,
      })
    ).url,
  );
}
