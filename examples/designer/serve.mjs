import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function serve({ host = "127.0.0.1", port = 0 } = {}) {
  if (!existsSync("dist/styles.css"))
    execFileSync(process.execPath, ["scripts/build.mjs"], { stdio: "inherit" });
  const { outputFiles } = await build({
    entryPoints: ["examples/designer/editor.js"],
    bundle: true,
    jsx: "automatic",
    format: "iife",
    platform: "browser",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    write: false,
  });
  const css = (
    await Promise.all(
      ["dist/styles.css", "examples/designer/designer.css"].map((file) =>
        readFile(file, "utf8"),
      ),
    )
  ).join("\n");
  const html = await readFile("examples/designer/index.html", "utf8");
  const resources = new Map([
    ["/", ["text/html", html]],
    ["/app.js", ["text/javascript", outputFiles[0].text]],
    ["/style.css", ["text/css", css]],
  ]);
  const server = createServer((req, res) => {
    const path = req.url.split("?")[0],
      file = resources.get(path);
    if (!file) {
      res.writeHead(path === "/favicon.ico" ? 204 : 404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", file[0] + "; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(file[1]);
  });
  await new Promise((ok, fail) =>
    server.once("error", fail).listen(port, host, ok),
  );
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
  const host = process.argv.includes("--host") ? arg("--host") : "127.0.0.1";
  const port = Number(
    process.argv.includes("--port") ? arg("--port") : (process.env.PORT ?? 0),
  );
  console.log((await serve({ host, port })).url);
}
