import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { after, test } from "node:test";
import { names, versions } from "../cli/archives.mjs";

const root = resolve(import.meta.dirname, "..");
const dir = mkdtempSync(join(tmpdir(), "agent constructor "));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const command = (...args) =>
  spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      npm_config_offline: "true",
    },
  });
const create = (...args) =>
  command(join(root, "cli/create-agent.mjs"), ...args);
const successful = (r) =>
  assert.equal(r.status, 0, r.error?.message || r.stderr);
function reject(target, reason, ...args) {
  const result = create(target, ...args);
  assert.equal(result.status, 1);
  assert.match(result.stderr, reason);
  assert.equal(existsSync(join(dir, target)), false);
}

function archive(name, prefix, files) {
  const stage = mkdtempSync(join(dir, "fixture-"));
  for (const [path, content] of Object.entries(files)) {
    const file = join(stage, prefix, path);
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  const output = join(dir, name);
  execFileSync("tar", ["-czf", output, "-C", stage, prefix]);
  return output;
}

test("packs the current UI Kit offline and scaffolds a movable sidebar without installing anything", () => {
  const pkg = read(join(root, "package.json"));
  assert.equal(pkg.version, versions.kit);
  assert.equal(pkg.name, names.kit);
  const out = join(dir, "side app");
  writeFileSync(join(dir, ".env.local"), "PRIVATE=fixture");
  const result = create(out, "--template", "sidebar");
  successful(result);
  assert.match(result.stdout, /4180\/\?mode=side/);
  const { archives, template } = read(join(out, "agent.json"));
  const file = join("vendor", archives.kit.filename);
  assert.equal(template, "sidebar");
  assert.equal(sha(join(out, file)), archives.kit.sha256);
  assert.equal(
    read(join(out, "package.json")).dependencies[names.kit],
    "file:" + file,
  );
  assert(!existsSync(join(out, "node_modules")));
  assert(!existsSync(join(out, ".env.local")));
  const second = join(dir, "chat");
  successful(create(second, "--kit", join(out, file)));
  assert.equal(read(join(second, "agent.json")).template, "chat");
  assert.equal(sha(join(second, file)), archives.kit.sha256);
  for (const name of [
    "starter/workspace.jsx",
    "starter/app.jsx",
    "sqlite-host.mjs",
  ]) {
    const relative = join("examples", name);
    assert.equal(sha(join(second, relative)), sha(join(root, relative)));
  }
  writeFileSync(join(second, file), "changed");
  const stale = command(join(second, "start.mjs"), "--check");
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /SHA256 mismatch/);
});

test("rejects conflicting inputs and never merges or deletes existing directories", () => {
  for (const arg of ["", "--bad-flag"]) assert.equal(create(arg).status, 1);
  reject("unknown", /Usage/, "--template", "invalid");
  reject("partial", /--host and --client/, "--template", "workspace");
  reject("extra", /--host and --client/, "--host", "unused");
  const out = join(dir, "reserved");
  mkdirSync(out);
  assert.equal(create(out).status, 1);
  assert.deepEqual(readdirSync(out), []);
  writeFileSync(join(out, "sentinel"), "keep");
  assert.equal(create(out).status, 1);
  assert.deepEqual(readdirSync(out), ["sentinel"]);
});

test("checks host and client pins, release checksums and isolates workspace assets", () => {
  const kit = archive("local-kit.tgz", "package", {
    "package.json": JSON.stringify(read(join(root, "package.json"))),
    "dist/react/index.js": "fixture",
    "dist/styles.css": "fixture",
    "examples/workspace/server.mjs": "fixture",
    "examples/workspace/app.jsx": "fixture",
    "examples/workspace/style.css": "fixture",
    "examples/workspace/unrelated": "do not copy",
  });
  const host = archive("host.tgz", "package", {
    "index.mjs": "fixture",
    "package.json": JSON.stringify({
      name: names.host,
      version: versions.host,
      peerDependencies: { [names.client]: versions.client },
    }),
  });
  const client = archive("client.tgz", "package", {
    "index.mjs": "fixture",
    "package.json": JSON.stringify({
      name: names.client,
      version: versions.client,
    }),
  });
  const opts = [
    "--template",
    "workspace",
    "--kit",
    kit,
    "--host",
    host,
    "--client",
  ];
  reject(
    "wrong-client",
    /Expected @shiluyuan\/agent-kernel-client/,
    ...opts,
    host,
  );
  const unsafe = archive("with-dotenv.tgz", "package", {
    "package.json": JSON.stringify({
      name: names.client,
      version: versions.client,
    }),
    "index.mjs": "fixture",
    ".env.local": "PRIVATE=fixture",
  });
  reject(
    "unsafe-client",
    /Unsafe or duplicate archive member/,
    ...opts,
    unsafe,
  );
  const stale = archive("stale.tgz", "package", {
    "package.json": JSON.stringify({ name: names.client, version: "0.0.0" }),
    "index.mjs": "fixture",
  });
  reject(
    "stale-client",
    /Expected @shiluyuan\/agent-kernel-client/,
    ...opts,
    stale,
  );
  const prefix = "agent-kernel-" + versions.worker + "-linux-x86_64";
  const worker = archive(prefix + ".tar.gz", prefix, {
    "bin/agent-kernel": "fixture",
    "examples/echo-bridge.mjs": "fixture",
    "bindings/node/index.mjs": "fixture",
    "bindings/node/package.json": JSON.stringify({
      name: names.client,
      version: versions.bundledClients[0],
    }),
  });
  const args = [...opts, client, "--kernel", worker];
  reject("missing-digest", /SHA256SUMS/, ...args);
  const sums = join(dir, "SHA256SUMS");
  writeFileSync(sums, "0".repeat(64) + "  " + basename(worker));
  reject("bad-digest", /SHA256 mismatch/, ...args);
  writeFileSync(sums, sha(worker) + "  " + basename(worker) + "\n");
  const out = join(dir, "workspace");
  successful(create(out, ...args));
  assert.deepEqual(readdirSync(join(out, "examples/workspace")).sort(), [
    "app.jsx",
    "server.mjs",
    "style.css",
  ]);
  const manifest = read(join(out, "agent.json"));
  for (const key of ["kit", "host", "client", "worker"])
    assert.equal(manifest.archives[key].version, versions[key]);
  const pkg = read(join(out, "package.json"));
  assert.equal(pkg.scripts["start:configured"], "node start.mjs --configured");
  assert.match(pkg.dependencies[names.host], /^file:vendor\//);
  assert.match(pkg.dependencies[names.client], /^file:vendor\//);
});
