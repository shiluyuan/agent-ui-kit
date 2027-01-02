import { build } from "esbuild";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Serve the pre-Hub playground for regression coverage and compatibility. */
export async function startLegacy(port = 0) {
  const { outputFiles } = await build({
    absWorkingDir: root,
    entryPoints: ["test/legacy-playground-app.jsx"],
    outdir: "demo-legacy",
    bundle: true,
    write: false,
    loader: { ".jsonl": "text" },
    define: { "process.env.NODE_ENV": '"production"' },
    entryNames: "legacy-playground",
  });
  const assets = new Map(
    outputFiles.map((file) => ["/" + file.path.split("/").pop(), file.contents]),
  );
  const script = [...assets.keys()].find((name) => name.endsWith(".js"));
  const style = [...assets.keys()].find((name) => name.endsWith(".css"));
  if (!script || !style) throw new Error("Legacy playground assets were not built");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Agent UI Kit · Legacy Playground</title><link rel="stylesheet" href="${style}"><style>*{box-sizing:border-box}body{margin:0;background:#f3f5f7;color:#27333b;font:14px system-ui,sans-serif}main{width:min(1280px,100%);margin:32px auto;padding:0 16px}main>header,.settings{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}main>header{margin-bottom:16px}h1{font-size:24px;margin:0}.secondary{margin:20px 0}.secondary summary{cursor:pointer;padding:10px 0}</style></head><body><div id="app"></div><script src="${script}"></script></body></html>`;
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/") {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(html);
    } else if (assets.has(pathname)) {
      response.setHeader(
        "Content-Type",
        pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
      );
      response.end(assets.get(pathname));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startLegacy(Number(process.env.PORT ?? 4174));
  console.log("http://127.0.0.1:" + server.address().port);
}
