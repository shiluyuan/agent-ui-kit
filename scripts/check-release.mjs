// Check the actual release archives against the checkout and their checksum list.
// Run from the repository root with Node.js 24 and tar.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dest = process.argv[2];
assert(dest, "Usage: node scripts/check-release.mjs <asset-directory>");
const names = ["@shiluyuan/agent-ui-kit"];
const packages = ["."].map((dir) =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
);
const versions = JSON.parse(readFileSync("cli/compatibility.json", "utf8"));
assert.equal(versions.kit, packages[0].version);
assert(versions.bundledClients.includes(versions.client));
const expected = [];
for (const [i, manifest] of packages.entries()) {
  const { name, version } = manifest;
  assert.equal(name, names[i]);
  assert.match(version, /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/);
  assert.equal(version.includes("-rc."), packages[0].version.includes("-rc."));
  const file = name.slice(1).replace("/", "-") + "-" + version + ".tgz";
  const path = join(dest, file);
  const extract = (entry) =>
    execFileSync("tar", ["-xOzf", path, "package/" + entry], { encoding: "utf8" });
  const packed = JSON.parse(extract("package.json"));
  assert.equal(packed.name, name);
  assert.equal(packed.version, version);
  assert.deepEqual(packed.peerDependencies, manifest.peerDependencies);
  assert.deepEqual(packed.exports, manifest.exports);
  assert.equal(packed.license, "MIT");
  assert(extract("LICENSE").includes("Permission is hereby granted"));
  assert.deepEqual(JSON.parse(extract("cli/compatibility.json")), versions);
  for (const entry of ["compatibility-rc.json", "archives.mjs", "create-agent.mjs", "start.mjs"]) {
    const file = "cli/" + entry;
    assert.equal(extract(file), readFileSync(file, "utf8"), "Stale " + file);
  }
  const files = new Set(
    execFileSync("tar", ["-tzf", path], { encoding: "utf8" }).trim().split("\n"),
  );
  for (const entry of [
    ...Object.values(packed.exports).flatMap((value) =>
      typeof value === "string" ? [value] : Object.values(value),
    ),
    ...Object.values(packed.bin ?? {}),
  ]) {
    assert(files.has("package/" + entry.replace(/^\.\//, "")), "Missing " + entry);
  }
  // The archive should ship the working example without local builds or model data.
  for (const path of [
    "demo/README.md", "demo/agent-demo/README.md", "demo/agent-demo/app.jsx", "demo/agent-demo/recording.json",
    "demo/agent-demo/build.mjs", "demo/agent-demo/setup.sh", "demo/agent-demo/icons/package-lock.json",
    "demo/agent-demo/backend/index.mjs", "demo/agent-demo/backend/bridge.mjs", "demo/agent-demo/backend/local.mjs",
    "demo/agent-demo/presets/agent-demo-day.json", "demo/agent-demo/presets/agent-demo-night.json",
    "examples/workspace/sessions/public-process.mjs",
  ]) {
    assert(files.has("package/" + path), "Missing " + path);
    assert.equal(extract(path), readFileSync(path, "utf8"), "Stale " + path);
  }
  for (const path of files) {
    if (path.startsWith("package/demo/"))
      assert(!/(?:^|\/)(?:build|node_modules|\.env[^/]*)(?:\/|$)|\.(?:gguf|sqlite|log)$/i.test(path), path);
  }
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  expected.push(digest + "  " + file);
  console.log(name, version, digest);
}
assert.deepEqual(
  readdirSync(dest).filter((file) => file.endsWith(".tgz")).sort(),
  expected.map((line) => line.slice(66)).sort(),
);
assert.deepEqual(
  readFileSync(join(dest, "SHA256SUMS"), "utf8").trimEnd().split("\n").sort(),
  expected.sort(),
);
