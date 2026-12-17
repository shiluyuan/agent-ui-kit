import { join, basename } from "node:path";
import { build } from "esbuild";

// Only the selected framework and explicitly enabled local tools enter the bundle.
export async function studio(dir, fallback) {
  const template = process.env.AGENT_TEMPLATE || fallback;
  const framework = process.env.AGENT_FRAMEWORK || "react";
  const allowed =
    fallback === "chat"
      ? ["chat", "sidebar", "floating", "copilot"]
      : ["workspace", "multi-agent"];
  if (!allowed.includes(template) || !["react", "vue"].includes(framework))
    throw Error("Unknown template or framework");
  const inspect = process.env.AGENT_INSPECT === "1";
  if (
    inspect &&
    (process.env.KERNEL_CONFIG ||
      (process.env.KERNEL_BACKEND &&
        process.env.KERNEL_BACKEND !== "bridge-v1"))
  )
    throw Error("Diagnostics require local echo");
  const vue = framework === "vue";
  const entry =
    template === "multi-agent"
      ? vue
        ? "team-vue.js"
        : "team-react.jsx"
      : vue
        ? "vue-app.js"
        : "app.jsx";
  const page = `<!doctype html><html lang="zh-CN" data-template="${template}" data-framework="${framework}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent Studio · ${fallback === "chat" ? "本地会话" : "工作台"}</title><link rel="stylesheet" href="/app.css">
${inspect ? '<link rel="stylesheet" href="/observe.css"><script defer src="/observe.js"></script>' : ""}
</head><body><div id="root"></div><script defer src="/app.js"></script></body></html>`;
  const assets = new Map(
    ["/", "/?mode=side", "/?mode=main"].map((path) => [
      path,
      ["text/html", page],
    ]),
  );
  const bundle = await build({
    entryPoints: {
      app: join(dir, entry),
      ...(inspect ? { observe: join(dir, "../observe.js") } : {}),
    },
    define: {
      __VUE_OPTIONS_API__: "true",
      __VUE_PROD_DEVTOOLS__: "false",
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
      __AGENT_INSPECT__: String(inspect),
    },
    bundle: true,
    jsx: "automatic",
    minify: true,
    write: false,
    outdir: "assets",
    platform: "browser",
    target: "es2022",
  });
  for (const output of bundle.outputFiles) {
    assets.set("/" + basename(output.path), [
      output.path.endsWith(".css") ? "text/css" : "text/javascript",
      output.contents,
    ]);
  }
  return { assets, template };
}
