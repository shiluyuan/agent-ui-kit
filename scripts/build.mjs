import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { build } from "esbuild";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import standalone from "ajv/dist/standalone/index.js";

const require = createRequire(import.meta.url);
const schema = JSON.parse(
  await readFile("docs/contracts/ui-event.schema.json", "utf8"),
);
const target = "src/core/generated";
await mkdir(target, { recursive: true });
await rm("dist", { recursive: true, force: true });

// Only the data shapes are projected to TypeScript. The full JSON Schema, including
// conditional scope checks and formats, is compiled for runtime validation below.
function typeOf(shape) {
  if (shape.$ref)
    return "Definitions[" + JSON.stringify(shape.$ref.split("/").at(-1)) + "]";
  if ("const" in shape) return JSON.stringify(shape.const);
  if (shape.enum) return shape.enum.map((x) => JSON.stringify(x)).join(" | ");
  if (shape.anyOf || shape.oneOf)
    return (shape.anyOf ?? shape.oneOf).map(typeOf).join(" | ");
  if (shape.type === "array")
    return "ReadonlyArray<" + typeOf(shape.items) + ">";
  if (shape.type === "object") {
    if (!shape.properties)
      return (
        "Readonly<Record<string," +
        typeOf(shape.additionalProperties ?? {}) +
        ">>"
      );
    const props = Object.entries(shape.properties).map(
      ([key, s]) =>
        "readonly " +
        JSON.stringify(key) +
        (shape.required?.includes(key) ? ": " : "?: ") +
        typeOf(s),
    );
    return "{ " + props.join("; ") + " }";
  }
  return (
    {
      integer: "number",
      number: "number",
      string: "string",
      null: "null",
      boolean: "boolean",
    }[shape.type] ?? "unknown"
  );
}
const definitions = Object.entries(schema.$defs).map(
  ([k, v]) => JSON.stringify(k) + ": " + typeOf(v),
);
await writeFile(
  target + "/types.ts",
  "export interface Definitions {\n" +
    definitions.join("\n") +
    "\n}\nexport type EventType = " +
    typeOf(schema.properties.type) +
    ";\n",
);
const ajv = new Ajv2020({
  code: { source: true },
  strictRequired: false,
  strictTypes: false,
  ownProperties: true,
});
addFormats(ajv);
await writeFile(target + "/validate.cjs", standalone(ajv, ajv.compile(schema)));
await writeFile(
  target + "/validate.d.ts",
  "declare const validate: (input: unknown) => boolean; export default validate;\n",
);
execFileSync(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.json"],
  { stdio: "inherit" },
);
await build({
  entryPoints: [target + "/validate.cjs"],
  outfile: "dist/core/generated/validate.js",
  bundle: true,
  format: "esm",
  minify: true,
  platform: "browser",
  target: "es2022",
});
const styles = await Promise.all(
  ["src/styles.css", "src/decisions.css", "src/tool-cards.css", "src/followup-queue.css", "src/agent-panel.css", "src/capabilities.css", "src/single-agent.css", "src/data-workspace.css", "src/artifact-editor.css", "src/session-workspace.css", "src/coding-surface.css", "src/activity-stream.css"].map((file) => readFile(file, "utf8")),
);
await writeFile("dist/decisions.css",await readFile("src/decisions.css","utf8"));
const workDetails = await readFile("src/work-details.css", "utf8");
await writeFile("dist/work-details.css", workDetails);
const typography = await readFile("src/typography.css", "utf8");
await writeFile("dist/typography.css", typography);
const workbench = await readFile("src/workbench.css", "utf8");
await writeFile("dist/workbench.css", workbench);
await writeFile("dist/styles.css", [...styles, workDetails, typography, workbench].join("\n"));
