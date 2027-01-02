// Inspect local releases without requiring or installing their JavaScript.
// Tar only writes selected template members to stdout during generation.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const versions = JSON.parse(
  readFileSync(new URL("./compatibility.json", import.meta.url), "utf8"),
);

// The stable profile remains the default for generated applications.
export const kernelCandidate = {
  ...versions,
  ...JSON.parse(
    readFileSync(new URL("./compatibility-rc.json", import.meta.url), "utf8"),
  ),
};

export const names = {
  kit: "@shiluyuan/agent-ui-kit",
  client: "@shiluyuan/agent-kernel-client",
  host: "@shiluyuan/agent-host",
};

function tar(...args) {
  return execFileSync("tar", args, { maxBuffer: 4 * 1024 * 1024 });
}

export function readMember(file, path) {
  const content = tar("-xOzf", file, path);
  if (!content.length) throw Error("Empty archive member: " + path);
  return content;
}

function assertLayout(file, prefix, required) {
  const paths = new Set();
  for (const path of tar("-tzf", file).toString().trimEnd().split("\n")) {
    if (
      !path.startsWith(prefix + "/") ||
      path.split("/").includes("..") ||
      /(^|\/)(\.env[^/]*|\.npmrc|\.git|\.ssh|[^/]+\.(pem|key|sqlite|sqlite-wal|sqlite-shm))(\/|$)/i.test(
        path,
      ) ||
      paths.has(path)
    )
      throw Error("Unsafe or duplicate archive member: " + path);
    paths.add(path);
  }
  assertMembers(paths, prefix, required);
  return paths;
}

function assertMembers(paths, prefix, required) {
  for (const path of required)
    if (!paths.has(prefix + "/" + path))
      throw Error(
        "Archive missing " +
          path +
          ". Build and package the matching release first.",
      );
}

function assertPolicyMembers(paths, prefix, required) {
  for (const file of required) {
    if (!paths.has(prefix + "/" + file) && !paths.has(prefix + "/dist/" + file))
      throw Error(
        "Archive missing " + file + ". Build and package the matching release first.",
      );
  }
}

function expectedDigest(file, required) {
  const sidecar = file + ".sha256";
  const source = existsSync(sidecar)
    ? sidecar
    : join(dirname(file), "SHA256SUMS");
  if (existsSync(source)) {
    const entries = readFileSync(source, "utf8")
      .split(/\r?\n/)
      .flatMap((line) => {
        const match = line.match(/^([a-f0-9]{64})\s+\*?(?:\.\/)?(.+)$/i);
        return match && match[2] === basename(file)
          ? [match[1].toLowerCase()]
          : [];
      });
    if (entries.length === 1) return entries[0];
    if (source === sidecar || entries.length)
      throw Error("Invalid checksum for " + basename(file));
  }
  if (required)
    throw Error("Expected " + basename(sidecar) + " or an entry in SHA256SUMS");
}

function copyArchive(source, vendor, filename, requireDigest) {
  const expected = expectedDigest(source, requireDigest);
  const path = join(vendor, filename);
  copyFileSync(source, path);
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (expected && sha256 !== expected)
    throw Error("SHA256 mismatch for " + basename(source));
  return { filename, sha256 };
}

export function copyPackage(key, source, vendor, required, profile = versions) {
  const name = names[key];
  const version = profile[key];
  const filename = name.slice(1).replace("/", "-") + "-" + version + ".tgz";
  const copy = copyArchive(source, vendor, filename, false);
  const path = join(vendor, filename);
  const entries = assertLayout(path, "package", ["package.json", ...required]);
  const pkg = JSON.parse(readMember(path, "package/package.json"));
  if (pkg.name !== name || pkg.version !== version)
    throw Error(
      "Expected " +
        name +
        "@" +
        version +
        ", got " +
        pkg.name +
        "@" +
        pkg.version,
    );
  if (key === "host" && pkg.peerDependencies?.[names.client] !== profile.client)
    throw Error("Host SDK must declare Kernel client " + profile.client);
  assertPolicyMembers(entries, "package", profile.policies?.[key] ?? []);
  return { copy: { ...copy, name, version }, pkg, path };
}

export function copyWorker(source, vendor, profile = versions) {
  const filename = basename(source);
  const match = filename.match(
    /^agent-kernel-([\w.+-]+)-linux-(x86_64|aarch64)\.tar\.gz$/,
  );
  if (!match || match[1] !== profile.worker)
    throw Error(
      "Expected agent-kernel-" + profile.worker + "-linux-ARCH.tar.gz",
    );
  const copy = copyArchive(source, vendor, filename, true);
  const path = join(vendor, filename);
  const prefix = filename.slice(0, -".tar.gz".length);
  assertLayout(path, prefix, [
    "bin/agent-kernel",
    "examples/echo-bridge.mjs",
    "bindings/node/dist/index.mjs",
    "bindings/node/package.json",
    ...(profile.policies?.client ?? []).map((file) => "bindings/node/dist/" + file),
  ]);
  const bundled = JSON.parse(
    readMember(path, prefix + "/bindings/node/package.json"),
  );
  if (
    bundled.name !== names.client ||
    !profile.bundledClients.includes(bundled.version)
  )
    throw Error("Incompatible bundled Kernel client " + bundled.version);
  return {
    ...copy,
    version: profile.worker,
    bundledClient: bundled.version,
    arch: match[2],
  };
}
