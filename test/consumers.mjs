// Run the host integration suites against installed packages outside the checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
if (args.length !== 2)
  throw Error("Usage: node test/consumers.mjs UI.tgz CLIENT.tgz");
const archives = args.map((file) => resolve(file));
const env = { ...process.env };
for (const key of [
  "LOOM_REPO",
  "MRI_REPO",
  "TOWER_REPO",
  "KERNEL_BIN",
  "CHROMIUM_PATH",
]) {
  assert.ok(env[key], "Set " + key);
  env[key] = resolve(env[key]);
}
const database = env.MRI_TEST_DATABASE_URL;
assert.ok(
  database,
  "Set MRI_TEST_DATABASE_URL to a disposable PostgreSQL database",
);
// Never opt into the individual suites' optional live model / external trace modes.
for (const key of [
  "KERNEL_E2E_CONFIG",
  "LOOM_LIVE_MODEL",
  "LOOM_KERNEL_MODEL",
  "TOWER_CODEX_TRACE",
  "MRI_TEST_DATABASE_URL",
])
  delete env[key];

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const dev = json(new URL("../package.json", import.meta.url)).devDependencies;
const cwd = mkdtempSync(join(tmpdir(), "agent-consumers-"));
const kit = "@shiluyuan/agent-ui-kit",
  client = "@shiluyuan/agent-kernel-client";
const installed = (name) => join(cwd, "node_modules", name);
try {
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--prefer-offline",
      "--package-lock=true",
      "--no-audit",
      "--no-fund",
      ...archives,
      "tsx@4.21.0",
      ...["react", "react-dom", "vue", "esbuild", "playwright-core"].map(
        (name) => name + "@" + dev[name],
      ),
    ],
    { cwd, env, stdio: "inherit" },
  );

  const pins = json(join(installed(kit), "cli/compatibility.json"));
  const lock = json(join(cwd, "package-lock.json")).packages;
  const results = {};
  for (const [name, key, file] of [
    [kit, "kit", archives[0]],
    [client, "client", archives[1]],
  ]) {
    const bytes = readFileSync(file);
    const manifest = json(join(installed(name), "package.json"));
    assert.equal(manifest.name, name);
    assert.equal(manifest.version, pins[key]);
    assert.equal(
      lock["node_modules/" + name].integrity,
      "sha512-" + createHash("sha512").update(bytes).digest("base64"),
    );
    results[key] = {
      version: manifest.version,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }
  const worker = execFileSync(env.KERNEL_BIN, ["--version"], {
    env,
    encoding: "utf8",
  }).trim();
  assert.equal(worker, "agent-kernel " + pins.worker);

  // Existing tests resolve relative dist, examples and bindings paths. All three
  // must come from the installed archives, including in the browser bundle.
  for (const folder of ["dist", "examples"])
    symlinkSync(join(installed(kit), folder), join(cwd, folder), "dir");
  mkdirSync(join(cwd, "bindings"));
  symlinkSync(installed(client), join(cwd, "bindings/node"), "dir");
  env.KERNEL_REPO = cwd;
  for (const subdir of ["test/support", "test/host-cards"])
    mkdirSync(join(cwd, subdir), { recursive: true });
  for (const file of [
    "tower.test.mjs",
    "tower-interop.mjs",
    "mri-native.mjs",
    "support/scenario.mjs",
    "browser-host.mjs",
    "host-cards/native.mjs",
    "host-cards/app.mjs",
    "host-cards/mri-host.mjs",
    "host-cards/mri-model.mjs",
    "host-cards/loom-host.mjs",
  ])
    copyFileSync(join(import.meta.dirname, file), join(cwd, "test", file));

  const run = (args, extra = {}) =>
    execFileSync(process.execPath, ["--import", "tsx", ...args], {
      cwd,
      env: { ...env, ...extra },
      stdio: "inherit",
    });
  run(["--test", "test/tower.test.mjs"]);
  run(["test/tower-interop.mjs"]);
  run(["test/mri-native.mjs"]);
  run(["test/host-cards/native.mjs", "loom"]);
  run(["test/host-cards/native.mjs", "mri"], {
    MRI_TEST_DATABASE_URL: database,
  });
  console.log(
    JSON.stringify({
      passed: true,
      ...results,
      worker,
      hosts: ["Tower", "MRI", "Loom"],
    }),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
