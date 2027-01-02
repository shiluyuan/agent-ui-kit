import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { studio } from "../studio.mjs";

const root = resolve(import.meta.dirname, "../..");
const fixtureRows = (name) => readFileSync(resolve(root, "docs/examples", name + ".jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
const text = (value) => typeof value === "string" ? value : Buffer.from(value).toString("utf8");
const bundle = async (entryPoints, options = {}) => {
  const result = await build({
    absWorkingDir: root,
    entryPoints,
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    ...options,
  });
  return result.outputFiles;
};
const file = (name) => readFileSync(resolve(root, name), "utf8");
const put = (assets, path, type, body) => assets.set(path, { type, body });
function rewritePage(html, prefix, css, js) {
  return html
    .replace(/href="\/[^\"]+\.css"/g, `href="${prefix}/${css}"`)
    .replace(/src="\/app\.js"/g, `src="${prefix}/${js}"`)
    .replace(/src="\/app\.css"/g, `src="${prefix}/app.css"`);
}
function prefixFetch(html, prefix) {
  return html.replace("<body>", `<body><script>const __legacyFetch=window.fetch.bind(window);window.fetch=(input,init)=>{if(typeof input==='string'&&input.startsWith('/')&&!input.startsWith('${prefix}'))input='${prefix}'+input;return __legacyFetch(input,init)};</script>`);
}
function addStudio(assets, id, studioAssets) {
  const prefix = `/legacy/${id}`;
  const page = text(studioAssets.get("/")[1])
    .replace(/href="\/app\.css"/g, `href="${prefix}/app.css"`)
    .replace(/src="\/app\.js"/g, `src="${prefix}/app.js"`)
    .replace("<body>", `<body><script>const __legacyFetch=window.fetch.bind(window);window.fetch=(input,init)=>{if(typeof input==='string'&&input.startsWith('/')&&!input.startsWith('${prefix}'))input='${prefix}'+input;return __legacyFetch(input,init)};</script>`);
  put(assets, `${prefix}/`, "text/html", page);
  for (const [name, [type, body]] of studioAssets) {
    if (name === "/") continue;
    put(assets, `${prefix}${name}`, type, body);
  }
}

export async function buildLegacyDemos() {
  const assets = new Map();
  const designerBundle = await bundle(["examples/designer/editor.js"], { jsx: "automatic" });
  put(assets, "/legacy/designer/", "text/html", rewritePage(file("examples/designer/index.html"), "/legacy/designer", "style.css", "app.js"));
  put(assets, "/legacy/designer/style.css", "text/css", file("dist/styles.css") + "\n" + file("examples/designer/designer.css"));
  put(assets, "/legacy/designer/app.js", "text/javascript", designerBundle[0].text);

  const workbenchBundle = await bundle(["examples/workbench/demo.jsx"], { jsx: "automatic" });
  put(assets, "/legacy/workbench/", "text/html", rewritePage(file("examples/workbench/index.html"), "/legacy/workbench", "styles.css", "app.js"));
  put(assets, "/legacy/workbench/styles.css", "text/css", file("dist/styles.css"));
  put(assets, "/legacy/workbench/app.js", "text/javascript", workbenchBundle[0].text);

  const soloBundle = await bundle(["examples/solo/app.js"]);
  put(assets, "/legacy/solo/", "text/html", prefixFetch(rewritePage(file("examples/solo/index.html"), "/legacy/solo", "solo.css", "app.js"), "/legacy/solo"));
  put(assets, "/legacy/solo/solo.css", "text/css", file("dist/styles.css") + "\n" + file("examples/solo/solo.css"));
  put(assets, "/legacy/solo/app.js", "text/javascript", soloBundle[0].text);

  addStudio(assets, "starter", (await studio(resolve(root, "examples/starter"), "chat")).assets);
  addStudio(assets, "workspace", (await studio(resolve(root, "examples/workspace"), "workspace")).assets);

  const devtoolsBundle = await bundle(["examples/hub/legacy-devtools-host.js"], { loader: { ".css": "empty" } });
  put(assets, "/legacy/devtools/", "text/html", `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent UI Kit · Devtools</title><link rel="stylesheet" href="/legacy/devtools/style.css"></head><body><main class="legacy-devtools-host"><h1>Agent UI Kit · Devtools</h1><p>原始诊断总线与事件调试面板。点击右侧“调试”查看实时事件。</p></main><script src="/legacy/devtools/app.js"></script></body></html>`);
  put(assets, "/legacy/devtools/style.css", "text/css", file("examples/devtools/style.css"));
  put(assets, "/legacy/devtools/app.js", "text/javascript", devtoolsBundle[0].text);

  const recording = JSON.parse(file("demo/agent-demo/recording.json"));
  const agentBundle = await build({
    absWorkingDir: root,
    entryPoints: ["demo/agent-demo/app.jsx"],
    nodePaths: [resolve(root, "node_modules"), resolve(root, "demo/agent-demo/icons/node_modules")],
    outdir: "agent-demo",
    bundle: true,
    write: false,
    minify: true,
    legalComments: "inline",
    jsx: "automatic",
    target: "es2022",
    charset: "utf8",
    define: { __REPLAY__: JSON.stringify(recording), "process.env.NODE_ENV": '"production"' },
  });
  const agentJs = agentBundle.outputFiles.find((item) => item.path.endsWith(".js"));
  const agentCss = agentBundle.outputFiles.find((item) => item.path.endsWith(".css"));
  put(assets, "/legacy/agent/", "text/html", `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent Demo · 助手工作台</title><style>${text(agentCss?.contents ?? "")}</style></head><body><div id="root"></div><script>${text(agentJs?.contents ?? "").replace(/<\/script/gi, "<\\/script")}</script></body></html>`);
  return assets;
}

const soloEvent = (sequence, type, data) => ({ version: 1, id: `solo:${sequence}`, sequence, sessionId: "demo", runId: "one", createdAt: `2026-06-01T00:00:0${sequence}Z`, type, data });
const soloEvents = [
  soloEvent(1, "run.started", { engine: "fixture" }),
  soloEvent(2, "message.completed", { messageId: "solo-user", role: "user", text: "请汇总当天三个渠道的受理工单量。" }),
  soloEvent(3, "tool.input.ready", { callId: "select-period", name: "select_period", input: {} }),
  soloEvent(4, "tool.started", { callId: "select-period", name: "select_period" }),
  soloEvent(5, "tool.completed", { callId: "select-period", name: "select_period", status: "succeeded", output: { date: "2026-06-01", values: [7, 11, 24] } }),
  soloEvent(6, "message.completed", { messageId: "solo-answer", role: "assistant", text: "42" }),
  soloEvent(7, "run.status", { status: "succeeded" }),
];
const soloView = {
  question: "请先让我选择统计日期，再汇总当天三个渠道的受理工单量。",
  model: "fixture",
  capabilities: { tools: { supported: true, clientProvided: true }, state: { snapshots: true, memory: true }, reasoning: { supported: false } },
  history: [], primary: null, files: [], durable: false, memory: { revision: 1, items: [] }, recalled: [], timings: { modelMs: [120], userWaitMs: 420, toolMs: 18 }, working: false, recovery: null, started: true,
  catalog: { revision: 1, items: [{ kind: "tool", id: "select_period", label: "选择统计日期", state: "ready", issues: [] }] }, preferences: { revision: 1, value: { presentation: "both" } }, events: soloEvents, finished: true,
  state: { version: 1, value: { date: "2026-06-01" } }, result: { date: "2026-06-01", values: [7, 11, 24] }, pending: [],
};
const workspaceEvents = fixtureRows("workspace").map((row) => ({ ...row, id: `legacy-workspace:${row.sequence}`, sessionId: "legacy-workspace" }));
const starterSession = "legacy-starter";
const starterState = { sessionId: starterSession, backend: "echo", checkpoint: { version: 1, sessionId: starterSession, through: 0, rows: [], recent: [] }, single: null, busy: false };
const json = (res, status, value) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };

export async function serveLegacyApi(req, res, pathname, url) {
  if (pathname.startsWith("/legacy/solo/")) {
    if (req.method !== "POST") return false;
    const op = pathname.slice("/legacy/solo/".length);
    if (op === "view" || op === "state" || op === "start" || op === "answer" || op === "configure" || op === "preferences" || op === "memory" || op === "retry") return json(res, 200, op === "state" ? soloView.state : soloView);
    if (op === "file") return json(res, 200, { history: [] });
    if (op === "revise") return json(res, 200, { status: "saved", history: [] });
    return json(res, 200, soloView);
  }
  if (pathname.startsWith("/legacy/starter/")) {
    const op = pathname.slice("/legacy/starter/".length);
    if (req.method === "GET" && op === "state") return json(res, 200, starterState);
    if (req.method === "POST" && ["reset", "change", "stop"].includes(op)) return json(res, 200, starterState);
    if (req.method === "POST" && op === "run") {
      res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" });
      const now = new Date().toISOString();
      const events = [
        { version: 1, id: "legacy-starter:user", sequence: 1, sessionId: starterSession, runId: "legacy-run", createdAt: now, type: "message.completed", data: { role: "user", text: "你好，Agent" } },
        { version: 1, id: "legacy-starter:assistant", sequence: 2, sessionId: starterSession, runId: "legacy-run", createdAt: now, type: "message.completed", data: { role: "assistant", text: "你好，我是本地回显助手。" } },
      ];
      for (const event of events) res.write(JSON.stringify({ event }) + "\n");
      res.end(JSON.stringify({ outcome: "succeeded" }) + "\n");
      return true;
    }
    return json(res, 404, {});
  }
  if (pathname.startsWith("/legacy/workspace/")) {
    const op = pathname.slice("/legacy/workspace/".length);
    if (req.method === "GET" && op === "sessions") return json(res, 200, { backend: "echo", sessions: [{ sessionId: "legacy-workspace", title: "原始 Workspace 回放", active: false }] });
    if ((req.method === "GET" || req.method === "POST") && (op === "history" || op === "events")) {
      const page = { events: workspaceEvents, nextCursor: String(workspaceEvents.length), hasMore: false };
      if (op === "events") {
        res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive" });
        res.write(`event: message\ndata: ${JSON.stringify(page)}\n\n`);
        const keepAlive = setInterval(() => res.write(": keep-alive\n\n"), 15000);
        req.on("close", () => clearInterval(keepAlive));
      } else json(res, 200, page);
      return true;
    }
    if (req.method === "POST" && ["run", "cancel", "resolve"].includes(op)) return json(res, 200, { runId: "legacy-run" });
    return json(res, 404, {});
  }
  return false;
}
