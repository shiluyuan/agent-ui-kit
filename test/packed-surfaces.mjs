// Execute the same browser scenario in an independent application that only has the release tarball.
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const [candidate, reactVersion = "19.2.0"] = process.argv.slice(2);
if (!candidate) throw Error("Expected the candidate .tgz path");
const archive = resolve(candidate);
const root = fileURLToPath(new URL("../", import.meta.url));
const app = await mkdtemp(join(tmpdir(), "packed-surfaces-"));
try {
  const dev = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  ).devDependencies;
  await writeFile(
    join(app, "package.json"),
    JSON.stringify({ name: "surface-consumer", private: true, type: "module" }),
  );
  execFileSync(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      archive,
      "react@" + reactVersion,
      "react-dom@" + reactVersion,
      "vue@3.3.13",
      "esbuild@" + dev.esbuild,
      "playwright-core@" + dev["playwright-core"],
    ],
    { cwd: app, stdio: "inherit" },
  );
  const target = join(app, "test");
  await mkdir(join(target, "host-cards"), { recursive: true });
  for (const file of [
    "comparison-browser.mjs",
    "comparison-app.jsx",
    "tool-cards-app.jsx",
    "tool-cards-browser.mjs",
    "comparison-model.mjs",
    "browser-host.mjs",
    "product-flows.mjs",
    "product-flows-app.jsx",
    "host-cards/loom-host.mjs",
  ])
    await copyFile(join(root, "test", file), join(target, file));
  await mkdir(join(app, "examples"));
  await copyFile(
    join(app, "node_modules/@shiluyuan/agent-ui-kit/examples/sqlite-host.mjs"),
    join(app, "examples/sqlite-host.mjs"),
  );
  execFileSync(process.execPath, ["test/comparison-browser.mjs"], {
    cwd: app,
    stdio: "inherit",
  });
  execFileSync(process.execPath, ["test/tool-cards-browser.mjs"], {
    cwd: app,
    stdio: "inherit",
  });
  execFileSync(process.execPath, ["test/product-flows.mjs"], {
    cwd: app,
    stdio: "inherit",
  });
  console.log(
    "PASS packed surfaces · SHA-256",
    createHash("sha256")
      .update(await readFile(archive))
      .digest("hex"),
  );
} finally {
  await rm(app, { recursive: true, force: true });
}
