import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, basename } from "node:path";
const here = import.meta.dirname,
  out = join(here, "build");
const replay = process.argv[2] === "--replay";
const results = replay
  ? JSON.parse(await readFile(new URL("./recording.json", import.meta.url), "utf8"))
  : null;
const bundle = await build({
  entryPoints: [join(here, "app.jsx")],
  nodePaths: [join(here, "icons/node_modules")],
  outdir: out,
  write: false,
  bundle: true,
  minify: true,
  legalComments: "inline",
  jsx: "automatic",
  target: "es2022",
  charset: "utf8",
  define: { __REPLAY__: JSON.stringify(results), "process.env.NODE_ENV": '"production"' },
});
const notice = await readFile(join(here, "LICENSES.txt"), "utf8");
const assets = Object.fromEntries(bundle.outputFiles.map((f) => [basename(f.path), f.text]));
assets["app.js"] = "/*!\n" + notice + "\n*/\n" + assets["app.js"];
const page =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Agent Demo · 助手工作台</title><link rel="icon" href="data:,">';
await mkdir(out, { recursive: true });
if (!replay) {
  for (const [file, body] of Object.entries(assets)) await writeFile(join(out, file), body);
  await writeFile(
    join(out, "index.html"),
    page +
      '<link rel="stylesheet" href="app.css"></head><body><div id="root"></div><script src="app.js" defer></script></body></html>',
  );
} else {
  const csp =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  await writeFile(
    join(out, "Agent-Demo-Workspace.html"),
    page +
      '<meta http-equiv="Content-Security-Policy" content="' +
      csp +
      '"><style>' +
      assets["app.css"] +
      '</style></head><body><div id="root"></div><script>' +
      assets["app.js"].replace(/<\/script/gi, "<\\/script") +
      "</script></body></html>",
  );
}
