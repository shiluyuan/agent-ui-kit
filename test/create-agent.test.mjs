import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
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
import { names, versions, kernelCandidate } from "../cli/archives.mjs";

const root = resolve(import.meta.dirname, "..");
const dir = mkdtempSync(join(tmpdir(), "agent constructor "));
after(() => rmSync(dir, { recursive: true, force: true }));
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const run = (env, ...args) =>
  spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      npm_config_offline: "true",
      ...env,
    },
  });
const command = (...args) => run({}, ...args);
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
    if (path === "bin/agent-kernel") chmodSync(file, 0o755);
  }
  const output = join(dir, name);
  execFileSync("tar", ["-czf", output, "-C", stage, prefix]);
  return output;
}

// A valid empty Wasm module has neither imports nor executable sections.
const emptyModule = Buffer.from("0061736d01000000", "hex");
function policies(profile, key, omit, prefix = "") {
  return Object.fromEntries((profile.policies?.[key] ?? [])
    .filter((name) => name !== omit)
    .map((name) => [prefix + name, emptyModule]));
}

function hostArchives(versionsForTest = versions, omit = "") {
  const host = archive("host-" + versionsForTest.host + omit + ".tgz", "package", {
    ...policies(versionsForTest, "host", omit),
    "dist/index.mjs": "fixture",
    "package.json": JSON.stringify({
      name: names.host,
      version: versionsForTest.host,
      peerDependencies: { [names.client]: versionsForTest.client },
    }),
  });
  const client = archive(
    "client-" + versionsForTest.client + omit + ".tgz",
    "package",
    {
      ...policies(versionsForTest, "client", omit),
      "dist/index.mjs": "fixture",
      "package.json": JSON.stringify({
        name: names.client,
        version: versionsForTest.client,
      }),
    },
  );
  return { host, client };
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
  assert.equal(read(join(second, "agent.json")).framework, "react");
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
  reject("framework", /--framework/, "--framework", "invalid");
  reject("blank", /--framework/, "--framework", " ");
  reject("partial", /--host and --client/, "--template", "workspace");
  reject(
    "team",
    /--host and --client/,
    "--template",
    "multi-agent",
    "--host",
    "unused",
  );
  reject(
    "unhosted",
    /--host and --client/,
    "--template",
    "copilot",
    "--client",
    "unused",
  );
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
    "examples/studio.mjs": "fixture",
    "examples/design.js": "fixture",
    "examples/agent-design.json": "null",
    "examples/observe.js": "fixture",
    "examples/devtools/index.js": "fixture",
    "examples/devtools/trace.js": "fixture",
    "examples/devtools/style.css": "fixture",
    "examples/workspace/transport.js": "fixture",
    "examples/workspace/server.mjs": "fixture",
    "examples/workspace/app.jsx": "fixture",
    "examples/workspace/style.css": "fixture",
    "examples/workspace/unrelated": "do not copy",
  });
  const { host, client } = hostArchives();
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
    "missing-vue",
    /dist\/vue\/index.js/,
    ...opts,
    client,
    "--framework",
    "vue",
  );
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
    "dist/index.mjs": "fixture",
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
    "dist/index.mjs": "fixture",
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
    "bindings/node/dist/index.mjs": "fixture",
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
    "transport.js",
  ]);
  const manifest = read(join(out, "agent.json"));
  for (const key of ["kit", "host", "client", "worker"])
    assert.equal(manifest.archives[key].version, versions[key]);
  const pkg = read(join(out, "package.json"));
  assert.equal(pkg.scripts["start:configured"], "node start.mjs --configured");
  assert.match(pkg.dependencies[names.host], /^file:vendor\//);
  assert.match(pkg.dependencies[names.client], /^file:vendor\//);
});

// Probe the launcher without downloading dependencies, opening a port, or
// invoking a model. A missing/wrong server import cannot print the expected data.
function checkLauncher(out, manifest, folder) {
  const { archives, framework, template } = manifest;
  for (const { name, version } of Object.values(archives)) {
    const pkg = join(out, "node_modules", name);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name, version }));
  }
  const kernel = join(out, "kernel");
  mkdirSync(join(kernel, "bindings/node"), { recursive: true });
  writeFileSync(
    join(kernel, "bindings/node/package.json"),
    JSON.stringify({
      name: names.client,
      version: versions.bundledClients[0],
    }),
  );
  mkdirSync(join(kernel, "bin"));
  const bin = join(kernel, "bin/agent-kernel");
  writeFileSync(bin, "#!/bin/sh\necho agent-kernel " + versions.worker + "\n");
  chmodSync(bin, 0o700);
  writeFileSync(
    join(out, "examples", folder, "server.mjs"),
    `
    const { AGENT_TEMPLATE, AGENT_FRAMEWORK, AGENT_INSPECT, KERNEL_CONFIG, KERNEL_MODEL, KERNEL_BACKEND } = process.env;
    console.log(JSON.stringify({ AGENT_TEMPLATE, AGENT_FRAMEWORK, AGENT_INSPECT, KERNEL_CONFIG, KERNEL_MODEL, KERNEL_BACKEND }));
  `,
  );
  const model = {
    KERNEL_CONFIG: "test-config",
    KERNEL_MODEL: "test-model",
    KERNEL_BACKEND: "test-backend",
  };
  const env = {
    ...model,
    KERNEL_DIR: kernel,
    AGENT_TEMPLATE: "stale",
    AGENT_FRAMEWORK: "stale",
    AGENT_INSPECT: "1",
  };
  const launch = (overrides, ...args) => {
    const result = run(
      { ...env, ...overrides },
      join(out, "start.mjs"),
      ...args,
    );
    successful(result);
    return JSON.parse(result.stdout);
  };
  const selection = { AGENT_TEMPLATE: template, AGENT_FRAMEWORK: framework };
  assert.deepEqual(launch({}), selection);
  if (template === "multi-agent") {
    assert.deepEqual(launch({ AGENT_INSPECT: "0" }, "--inspect"), {
      ...selection,
      AGENT_INSPECT: "1",
    });
    assert.deepEqual(launch({}, "--configured"), { ...selection, ...model });
  }
}

test("scaffolds all twelve template and framework pairs from one packaged UI Kit", async (t) => {
  const [packed] = JSON.parse(
    execFileSync(
      "npm",
      ["pack", "--offline", "--ignore-scripts", "--json", root],
      {
        cwd: dir,
        encoding: "utf8",
        env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir },
      },
    ),
  );
  const kit = join(dir, packed.filename);
  // Compare with the immutable pack being consumed, even when the working
  // tree changes while these twelve projects are being generated.
  execFileSync("tar", [
    "-xzf",
    kit,
    "-C",
    dir,
    "package/examples",
    "package/package.json",
  ]);
  const { host, client } = hostArchives();
  const { devDependencies } = read(join(dir, "package/package.json"));
  for (const framework of ["react", "vue"]) {
    for (const template of [
      "chat",
      "sidebar",
      "floating",
      "copilot",
      "workspace",
      "multi-agent",
    ]) {
      await t.test(framework + " " + template, () => {
        const team = template === "multi-agent";
        const hosted = team || template === "workspace";
        const folder = hosted ? "workspace" : "starter";
        const vue = framework === "vue";
        const out = join(dir, framework + "-" + template);
        const extra = hosted ? ["--host", host, "--client", client] : [];
        successful(
          create(
            out,
            "--kit",
            kit,
            "--template",
            template,
            "--framework",
            framework,
            ...extra,
          ),
        );
        const manifest = read(join(out, "agent.json"));
        assert.equal(manifest.template, template);
        assert.equal(manifest.framework, framework);
        const { dependencies, scripts } = read(join(out, "package.json"));
        assert.equal(scripts["dev:inspect"], "node start.mjs --inspect");
        const expected = {};
        for (const key of hosted ? ["kit", "host", "client"] : ["kit"]) {
          expected[names[key]] =
            "file:vendor/" + manifest.archives[key].filename;
        }
        for (const name of vue
          ? ["vue", "esbuild"]
          : ["react", "react-dom", "esbuild"]) {
          expected[name] = devDependencies[name];
        }
        assert.deepEqual(dependencies, expected);
        const entry = team
          ? vue
            ? "team-vue.js"
            : "team-react.jsx"
          : vue
            ? "vue-app.js"
            : "app.jsx";
        const files = [
          entry,
          "server.mjs",
          "transport.js",
          team ? "team.css" : "style.css",
        ];
        if (team) files.push("team.js", "team-view.js");
        if (hosted && vue) files.push("vue-conversation.js");
        if (!hosted)
          files.push(
            vue ? "vue-editor.js" : "workspace.jsx",
            "copilot.js",
            "runtime.mjs",
          );
        const paths = [
          "devtools/index.js",
          "agent-design.json",
          "design.js",
          "devtools/trace.js",
          "devtools/style.css",
          "observe.js",
          "studio.mjs",
          ...files.map((name) => join(folder, name)),
        ];
        if (!hosted) paths.push("sqlite-host.mjs");
        const actual = readdirSync(join(out, "examples"), { recursive: true });
        assert.deepEqual(actual.sort(), [...paths, "devtools", folder].sort());
        for (const file of paths) {
          assert.equal(
            sha(join(out, "examples", file)),
            sha(join(dir, "package/examples", file)),
            file,
          );
        }
        const guide = readFileSync(join(out, "README.md"), "utf8");
        assert(guide.includes("(examples/" + folder + "/" + entry + ")"));
        assert.match(guide, /npm run dev:inspect/);
        checkLauncher(out, manifest, folder);
      });
    }
  }
});

test("Kernel preview is opt-in, pins the full stack and rejects mixed packages", () => {
  assert.equal(versions.worker, "0.7.0");
  assert.equal(versions.client, "0.7.0");
  assert.equal(versions.host, "0.5.0");
  assert.equal(versions.policies, undefined);
  const help = create("--help");
  successful(help);
  assert.ok(help.stdout.includes(kernelCandidate.client));
  assert.ok(help.stdout.includes(kernelCandidate.host));
  const stable = hostArchives();
  const { host, client } = hostArchives(kernelCandidate);
  const flags = ["--template", "sidebar", "--framework", "vue", "--durable"];
  const src = join(dir, "preview");
  const prefix = "agent-kernel-" + kernelCandidate.worker + "-linux-x86_64";
  const workerFiles = {
    "bin/agent-kernel": "#!/bin/sh\necho agent-kernel " + kernelCandidate.worker + "\n",
    "examples/echo-bridge.mjs": "fixture",
    "bindings/node/dist/index.mjs": "fixture",
    "bindings/node/package.json": JSON.stringify({
      name: names.client,
      version: kernelCandidate.client,
    }),
  };
  const worker = archive(prefix + ".tar.gz", prefix, {
    ...workerFiles, ...policies(kernelCandidate, "client", null, "bindings/node/dist/"),
  });
  writeFileSync(
    worker + ".sha256",
    sha(worker) + "  " + basename(worker) + "\n",
  );
  const stack = [
    ...flags,
    "--host",
    host,
    "--client",
    client,
    "--kernel",
    worker,
  ];
  successful(create(src, "--kernel-rc", ...stack));
  const result = read(join(src, "agent.json"));
  assert.deepEqual(result.versions, kernelCandidate);
  for (const name of ["host", "client", "worker"])
    assert.equal(result.archives[name].version, kernelCandidate[name]);
  const kit = join(src, "vendor", result.archives.kit.filename);
  // Exercise the packed CLI in isolation. A checkout can hide a missing
  // candidate manifest or a hard-coded dependency on the source tree.
  const extracted = mkdtempSync(join(dir, "packed-"));
  execFileSync("tar", ["-xzf", kit, "-C", extracted]);
  const cli = join(extracted, "package", "cli");
  assert.deepEqual({ ...versions, ...read(join(cli, "compatibility-rc.json")) }, kernelCandidate);
  const packed = join(dir, "packed-rc");
  successful(command(join(cli, "create-agent.mjs"), packed, "--kit", kit, "--kernel-rc", ...stack));
  assert.deepEqual(read(join(packed, "agent.json")).versions, kernelCandidate);
  // Simulate npm's installed bytes without network access or package scripts.
  for (const { name, filename } of Object.values(result.archives)) {
    if (!name) continue;
    const target = join(src, "node_modules", name);
    mkdirSync(target, { recursive: true });
    execFileSync("tar", [
      "-xzf", join(src, "vendor", filename), "--strip-components=1", "-C", target,
    ]);
  }
  if (process.platform === "linux" && process.arch === "x64")
    successful(command(join(src, "start.mjs"), "--check"));
  for (const [key, file] of [["client", "workflow-policy.wasm"], ["host", "memory-policy.wasm"]]) {
    const missing = hostArchives(kernelCandidate, file);
    reject("rc-missing-" + key, new RegExp("Archive missing " + file),
      ...flags, "--kernel-rc", "--kit", kit, "--host", missing.host, "--client", missing.client);
  }
  const stale = prefix.replace("x86_64", "aarch64");
  const incomplete = archive(stale + ".tar.gz", stale, {
    ...workerFiles, ...policies(kernelCandidate, "client", "workflow-policy.wasm", "bindings/node/dist/"),
  });
  writeFileSync(incomplete + ".sha256", sha(incomplete) + "  " + basename(incomplete) + "\n");
  reject("rc-missing-bundle", /Archive missing bindings\/node\/dist\/workflow-policy\.wasm/,
    "--kernel-rc", "--kit", kit, "--kernel", incomplete);
  reject("rc-default", /Expected .*agent-host/, ...stack, "--kit", kit);
  reject(
    "rc-mixed",
    /Expected .*kernel-client/,
    ...flags,
    "--kernel-rc",
    "--kit",
    kit,
    "--host",
    host,
    "--client",
    stable.client,
  );
  reject(
    "stable-rc-worker",
    /Expected agent-kernel-/,
    "--kit",
    kit,
    "--kernel",
    worker,
  );
});
