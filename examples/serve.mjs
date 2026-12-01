import { build } from "esbuild";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
export async function start(port = 0) {
  const { outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: ["examples/playground.jsx"],
    outdir: "demo",
    bundle: true,
    write: false,
    loader: { ".jsonl": "text" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const assets = new Map(
    outputFiles.map((f) => ["/" + f.path.split("/").pop(), f.contents]),
  );
  const html =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Agent UI Kit</title><link rel="stylesheet" href="/playground.css"><style>*{box-sizing:border-box}body{margin:0;background:#f3f5f7;color:#27333b;font:14px system-ui,sans-serif}main{width:min(1280px,100%);margin:32px auto;padding:0 16px}main>header,.settings{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}main>header{margin-bottom:16px}h1{font-size:24px;margin:0}.secondary{margin:20px 0}.secondary summary{cursor:pointer;padding:10px 0}</style><div id="app"></div><script src="/playground.js"></script></html>';
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
    } else if (assets.has(req.url)) {
      res.setHeader(
        "Content-Type",
        req.url.endsWith(".css") ? "text/css" : "text/javascript",
      );
      res.end(assets.get(req.url));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((yes, no) => {
    server.once("error", no);
    server.listen(port, "127.0.0.1", yes);
  });
  return server;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await start(Number(process.env.PORT ?? 4173));
  console.log("http://127.0.0.1:" + server.address().port);
}
