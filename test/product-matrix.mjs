// Run only with trusted, previously checksum-verified archives.
// All temporary installs live outside the UI Kit package's self-reference.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

const files = process.argv.slice(2).map((file) => resolve(file));
if (files.length !== 5)
  throw Error(
    "Usage: node test/product-matrix.mjs UI.tgz CLIENT.tgz HOST.tgz WORKER.tar.gz PREVIOUS_UI.tgz",
  );
const [kit, client, host, worker, previous] = files;
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const digest = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const {
  KERNEL_DIR,
  KERNEL_BIN,
  KERNEL_MODEL,
  KERNEL_BACKEND,
  KERNEL_CONFIG,
  HOST_DB,
  ...env
} = process.env;
const run = (cmd, args, cwd, extra = {}) =>
  execFileSync(cmd, args, { cwd, env: { ...env, ...extra }, stdio: "inherit" });
const root = mkdtempSync(join(tmpdir(), "agent product matrix "));
const app = join(root, "workspace");
function extract(file, key) {
  const dest = join(root, key);
  mkdirSync(dest);
  run("tar", ["-xzf", file, "--strip-components=1", "-C", dest], root);
  return dest;
}
function checkInstall(expected, installed) {
  for (const entry of readdirSync(expected, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) continue;
    assert(entry.isFile(), "Unexpected archive link");
    const path = join(entry.parentPath, entry.name);
    const name = relative(expected, path);
    assert.equal(
      digest(join(installed, name)),
      digest(path),
      "Installed file differs: " + name,
    );
  }
}
try {
  const unpacked = extract(kit, "kit");
  const pins = json(join(unpacked, "cli/compatibility.json"));
  assert.deepEqual(
    pins,
    json(join(import.meta.dirname, "../cli/compatibility.json")),
  );
  const oldPackage = JSON.parse(
    execFileSync("tar", ["-xOzf", previous, "package/package.json"]),
  );
  assert.equal(oldPackage.name, "@shiluyuan/agent-ui-kit");
  assert.notEqual(
    oldPackage.version,
    pins.kit,
    "Provide the previous release as the last argument",
  );
  run(
    process.execPath,
    [
      join(unpacked, "cli/create-agent.mjs"),
      app,
      "--template",
      "workspace",
      "--kit",
      kit,
      "--client",
      client,
      "--host",
      host,
      "--kernel",
      worker,
    ],
    root,
  );
  run(
    "npm",
    ["install", "--no-fund", "--no-audit", "--package-lock=true"],
    app,
  );
  const { versions, archives } = json(join(app, "agent.json"));
  assert.deepEqual(versions, pins);
  const lock = json(join(app, "package-lock.json")).packages;
  for (const [key, file] of Object.entries({ kit, client, host, worker })) {
    const record = archives[key];
    assert.equal(record.version, pins[key]);
    assert.equal(record.sha256, digest(file));
    assert.equal(digest(join(app, "vendor", record.filename)), record.sha256);
    if (key === "worker") continue;
    const path = "node_modules/" + record.name;
    assert.equal(lock[path].resolved, "file:vendor/" + record.filename);
    assert.equal(
      lock[path].integrity,
      "sha512-" +
        createHash("sha512").update(readFileSync(file)).digest("base64"),
    );
    checkInstall(
      key === "kit" ? unpacked : extract(file, key),
      join(app, path),
    );
  }
  const workspace = join(app, "examples/workspace");
  assert.deepEqual(readdirSync(workspace).sort(), [
    "app.jsx",
    "server.mjs",
    "style.css",
    "transport.js",
  ]);
  // The generator selects one framework and layout. Compare every
  // generated example (including the shared server and diagnostics) byte for byte.
  checkInstall(join(app, "examples"), join(unpacked, "examples"));
  run(process.execPath, ["start.mjs", "--check"], app);
  // The browser fixture swaps only its temporary bridge for a decision test.
  // Pass server.mjs directly because start.mjs intentionally pins its own bundle.
  run(
    process.execPath,
    [
      join(import.meta.dirname, "workspace-browser.mjs"),
      join(app, "examples/workspace/server.mjs"),
    ],
    app,
    {
      KERNEL_DIR: extract(worker, "worker"),
    },
  );
  run(
    process.execPath,
    [join(import.meta.dirname, "upgrade.mjs"), previous, kit],
    root,
  );
  console.log(
    "PASS product matrix",
    JSON.stringify({
      previous: oldPackage.version,
      versions,
      sha256: Object.fromEntries(
        Object.entries(archives).map(([key, value]) => [key, value.sha256]),
      ),
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
