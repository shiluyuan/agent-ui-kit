import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function demo() {
  const { outputFiles } = await build({
    entryPoints: ["examples/workbench/demo.jsx"],
    bundle: true,
    jsx: "automatic",
    format: "iife",
    platform: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    write: false,
  });
  const css = await readFile("dist/styles.css", "utf8");
  const html = await readFile("examples/workbench/index.html", "utf8");
  const resources = new Map([
    ["/", ["text/html", html]],
    ["/app.js", ["text/javascript", outputFiles[0].text]],
    ["/styles.css", ["text/css", css]],
  ]);
  const server = createServer((req, res) => {
    const file = resources.get(req.url.split("?")[0]);
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", file[0] + "; charset=utf-8");
    res.end(file[1]);
  });
  await new Promise((ok, fail) =>
    server
      .once("error", fail)
      .listen(Number(process.env.PORT ?? 0), "127.0.0.1", ok),
  );
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log((await demo()).url);
