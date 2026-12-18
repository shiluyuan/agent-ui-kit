// Run after npm run build. Upstream sources live only in an isolated temp directory.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const sha = "e27855aef5b73d505c9afd5b5854f6e0d242c247";
const cwd = mkdtempSync(join(tmpdir(), "ag-interop-"));
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
try {
  const archive = process.env.AG_UI_ARCHIVE
    ? resolve(process.env.AG_UI_ARCHIVE)
    : join(cwd, "ag.tar.gz");
  if (!process.env.AG_UI_ARCHIVE)
    run(
      "curl",
      "-fsSL",
      "https://codeload.github.com/ag-ui-protocol/ag-ui/tar.gz/" + sha,
      "-o",
      archive,
    );
  assert.equal(
    createHash("sha256").update(readFileSync(archive)).digest("hex"),
    "2609d02f512a80906083d13128753fea603759abd86432b05296dac6483cbe8d",
  );
  const folder = "sdks/typescript/packages/client/src/conformance";
  run(
    "tar",
    "xzf",
    archive,
    "--strip-components=1",
    ...["spec/1.0", "spec/harness", folder, "sdks/fixtures"].map(
      (p) => "ag-ui-" + sha + "/" + p,
    ),
  );
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      name: "verify-protocol",
      private: true,
      type: "module",
      dependencies: {
        "@ag-ui/client": "1.0.5",
        "@ag-ui/core": "1.0.5",
        "@copilotkit/aimock": "1.37.4",
        ajv: "8.20.0",
        "ajv-formats": "3.0.1",
        vitest: "4.0.18",
        zod: "4.3.6",
      },
    }),
  );
  writeFileSync(
    join(cwd, "vitest.config.mjs"),
    'export default {resolve:{alias:{"@/agent":"@ag-ui/client"}}}',
  );
  run("npm", "install", "--ignore-scripts", "--no-audit", "--no-fund");
  const dir = folder + "/__tests__/",
    up = dir + "streams.test.ts";
  const vitest = (...args) =>
    run("node", "node_modules/vitest/vitest.mjs", "run", ...args);
  vitest(
    "spec/harness/fixtures.test.ts",
    "spec/harness/conformance.test.ts",
    "spec/harness/schema.test.ts",
    up,
  );
  const original = readFileSync(join(cwd, up), "utf8"),
    needle =
      'assertExpectation(result, resolveExpectation(fixture, "typescript"));';
  assert.equal(original.split(needle).length, 2);
  const lane = fileURLToPath(new URL("./ag-ui-lane.mjs", import.meta.url));
  writeFileSync(
    join(cwd, dir + "projection.test.ts"),
    "import {checkProjection} from " +
      JSON.stringify(lane) +
      ";\n" +
      original.replace(needle, needle + "\n      checkProjection(result);"),
  );
  vitest(dir + "projection.test.ts");
  if (process.env.KERNEL_REPO)
    run(
      "node",
      fileURLToPath(new URL("./ag-ui-turns.mjs", import.meta.url)),
      cwd,
    );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
