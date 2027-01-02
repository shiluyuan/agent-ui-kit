// Shared by generated apps. The development default cannot select a paid model.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = import.meta.dirname;
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { template, framework, versions, archives, durable } = read(
  join(root, "agent.json"),
);
const { worker } = archives;
const configured = process.argv[2] === "--configured";
const checking = process.argv[2] === "--check";

// Validate optional features during the explicit offline check. Normal starts
// leave Wasm loading to the SDKs. No module is instantiated by this check.
function checkPolicies(key, directory) {
  for (const file of versions.policies?.[key] ?? []) {
    const direct = join(directory, file);
    const modern = join(directory, "dist", file);
    const path = existsSync(direct) ? direct : modern;
    if (!existsSync(path) || !WebAssembly.validate(readFileSync(path)))
      throw Error("Invalid " + key + " policy module " + file);
  }
}

// The generated source only contains the selected framework and entry point.
// Ignore inherited template overrides and keep inspection local and opt-in.
process.env.AGENT_TEMPLATE = template;
if (durable === true) process.env.AGENT_SINGLE_DIR = join(root, ".agent-data");
else delete process.env.AGENT_SINGLE_DIR;
process.env.AGENT_FRAMEWORK = framework;
if (process.argv[2] === "--inspect") process.env.AGENT_INSPECT = "1";
else delete process.env.AGENT_INSPECT;
if (!configured) {
  for (const key of ["KERNEL_CONFIG", "KERNEL_MODEL", "KERNEL_BACKEND"])
    delete process.env[key];
}
for (const [key, item] of Object.entries(archives)) {
  const path = join(root, "vendor", item.filename);
  const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (sha !== item.sha256) throw Error("SHA256 mismatch for " + item.filename);
  if (item.name) {
    if (checking) {
      // Local candidates may share a version string. Match the actual
      // installed files against the previously verified archive.
      const tar = (op) =>
        execFileSync("tar", [op, path], { maxBuffer: 32 * 1024 * 1024 });
      const content = tar("-xOzf");
      let offset = 0;
      for (const member of tar("-tzf").toString().trimEnd().split("\n")) {
        if (member.endsWith("/")) continue;
        if (!member.startsWith("package/") || member.split("/").includes(".."))
          throw Error("Invalid package entry");
        const bytes = readFileSync(
          join(root, "node_modules", item.name, member.slice(8)),
        );
        if (!content.subarray(offset, offset + bytes.length).equals(bytes))
          throw Error(
            "Installed file differs from " +
              item.name +
              ": " +
              member +
              ". Run npm ci.",
          );
        offset += bytes.length;
      }
      if (offset !== content.length)
        throw Error("Incomplete installed package " + item.name);
      checkPolicies(key, join(root, "node_modules", item.name));
    }
    const pkg = read(join(root, "node_modules", item.name, "package.json"));
    if (pkg.name !== item.name || pkg.version !== item.version)
      throw Error(
        "Installed version mismatch for " + item.name + ". Run npm ci.",
      );
  }
}
if (worker && !configured) {
  if (
    process.platform !== "linux" ||
    process.arch !== (worker.arch === "x86_64" ? "x64" : "arm64")
  )
    throw Error("The bundled Kernel requires Linux " + worker.arch);
  const dir = mkdtempSync(join(tmpdir(), "agent-runtime-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  execFileSync("tar", [
    "-xzf",
    join(root, "vendor", worker.filename),
    "--strip-components=1",
    "-C",
    dir,
  ]);
  process.env.KERNEL_DIR = dir;
  delete process.env.KERNEL_BIN;
}

if (!process.env.KERNEL_DIR)
  throw Error("Set KERNEL_DIR to an extracted Kernel release. See README.md.");
const dir = resolve(process.env.KERNEL_DIR);
const binary = process.env.KERNEL_BIN
  ? resolve(process.env.KERNEL_BIN)
  : join(
      dir,
      existsSync(join(dir, "bin/agent-kernel")) ? "bin" : "target/release",
      "agent-kernel",
    );
const expected = "agent-kernel " + versions.worker;
const actual = execFileSync(binary, ["--version"], {
  encoding: "utf8",
  timeout: 10000,
}).trim();
if (actual !== expected)
  throw Error("Expected " + expected + ", got " + actual);
const client = read(join(dir, "bindings/node/package.json"));
if (
  client.name !== "@shiluyuan/agent-kernel-client" ||
  !versions.bundledClients.includes(client.version)
)
  throw Error("Incompatible Kernel client " + client.version);
process.env.KERNEL_BIN = binary;
process.env.KERNEL_DIR = dir;
if (checking) {
  checkPolicies("client", join(dir, "bindings/node"));
  console.log(
    "Verified",
    actual,
    "client",
    archives.client?.version ?? client.version,
    "UI Kit",
    archives.kit.version,
    "host",
    archives.host?.version ?? "local",
  );
} else if (template === "workspace" || template === "multi-agent")
  await import("./examples/workspace/server.mjs");
else await import("./examples/starter/server.mjs");
