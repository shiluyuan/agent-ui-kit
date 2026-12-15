// Exercise both public distribution archives as a new Node 24 application, outside either checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [uiPath, kernelPath] = process.argv.slice(2);
if (!uiPath || !kernelPath)
  throw Error("Usage: node test/packed-pair.mjs UI.tgz EXTRACTED_KERNEL");
const archive = resolve(uiPath),
  distro = resolve(kernelPath);
const app = await mkdtemp(join(tmpdir(), "agent consumer "));
try {
  await writeFile(
    join(app, "package.json"),
    JSON.stringify({ name: "first-agent-app", private: true, type: "module" }),
  );
  const npm = (args) =>
    execFileSync("npm", args, { cwd: app, encoding: "utf8" });
  const [sdk] = JSON.parse(
    npm(["pack", "--json", join(distro, "bindings/node")]),
  );
  npm([
    "install",
    "--no-audit",
    "--no-fund",
    archive,
    join(app, sdk.filename),
    "react@19.2.0",
    "react-dom@19.2.0",
    "vue@3.3.13",
  ]);
  const node = (args, env = process.env) =>
    execFileSync(process.execPath, args, { cwd: app, env, encoding: "utf8" });
  const config = join(app, "kernel.json"),
    journal = join(app, "first-run.sqlite");
  await writeFile(
    config,
    JSON.stringify({
      workspaces: { demo: app },
      policies: {
        demo: {
          workspaces: ["demo"],
          backends: ["bridge-v1"],
          bridgeAgents: ["echo"],
          capabilities: ["stream"],
        },
      },
      backends: {},
      bridgeAgents: {
        echo: {
          program: {
            command: process.execPath,
            args: [join(distro, "examples", "echo-bridge.mjs")],
          },
          capabilities: ["stream"],
        },
      },
    }),
  );
  const binary = join(distro, "bin", "agent-kernel");
  const code = `
    import assert from "node:assert/strict";
    import {createKernelClient} from "@shiluyuan/agent-kernel-client";
    const rows=[];
    const worker=await createKernelClient({binary:process.argv[1],config:process.argv[2],commitEvent:e=>rows.push(e)});
    try{
      assert.ok((await worker.catalog("demo","demo")).backends.some(b=>b.agentRef==="echo"&&b.available));
      await worker.start({backend:"bridge-v1",agentRef:"echo",workspaceRef:"demo",policyRef:"demo",input:"Installed client",requiredCapabilities:["stream"],executionId:"e",epoch:"1",sessionId:"s",runId:"r"});
      assert.equal((await worker.completion).data.cleanup,"confirmed");
      assert.ok(rows.some(e=>e.type==="message.completed"&&e.data.text==="Installed client"));
    }finally{await worker.close();}
  `;
  node(["--input-type=module", "-e", code, binary, config]);
  // Older worker archives are still tested by the compatibility job.
  const features = node(["--input-type=module", "-e",
    'import * as host from "@shiluyuan/agent-kernel-client";console.log(typeof host.createWorkflow)']);
  if (features.trim() === "function") {
    for (const file of ["packed-workflow.mjs", "workflow-peer.mjs"])
      await copyFile(new URL(file, import.meta.url), join(app, file));
    const result = node(["packed-workflow.mjs", binary]);
    assert.match(result, /PASS packaged Kernel and UI Kit/);
    process.stdout.write(result);
  }
  const env = { ...process.env, KERNEL_JOURNAL: journal };
  delete env.KERNEL_BIN;
  node([join(distro, "examples", "quickstart.mjs")], env);
  const example = join(
    app,
    "node_modules",
    "@shiluyuan",
    "agent-ui-kit",
    "examples",
    "replay.mjs",
  );
  for (const framework of ["react", "vue"]) {
    assert.match(node([example, framework]), /提交时附上运行记录/);
    assert.match(
      node([example, framework, journal]),
      /Hello from Agent Kernel/,
    );
  }
  console.log(
    "PASS installed worker and Node client, packaged transcripts and actual SQLite replay in React and Vue",
  );
} finally {
  await rm(app, { recursive: true, force: true });
}
