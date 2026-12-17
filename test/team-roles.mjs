// KERNEL_SOURCE=../agent-kernel KERNEL_BIN=/path/to/agent-kernel node test/team-roles.mjs
// Exercise the workspace HTTP service with a real worker and a local Codex protocol peer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

if (process.argv[2] === "--peer") await peer();
else await verify();

// Return only the role and lifecycle phase. Private instructions never enter the reply.
async function peer() {
  await appendFile(process.argv[3], "started\n");
  let role, threadId, phase;
  const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const reply = (result) => send({ id, result });
    if (method === "thread/start" || method === "thread/resume") {
      assert.doesNotMatch(
        params.developerInstructions,
        /Injected from browser/,
      );
      const label = /^作为(策划|工程师|评审)/.exec(
        params.developerInstructions,
      )?.[1];
      role = { 策划: "plan", 工程师: "build", 评审: "review" }[label];
      assert.ok(role, "Missing server role");
      phase = method;
      threadId = "thread-" + role;
      if (method === "thread/resume") {
        assert.equal(params.threadId, threadId);
        assert.equal(params.excludeTurns, true);
      }
      reply({ thread: { id: threadId } });
    } else if (method === "turn/start") {
      assert.equal(params.threadId, threadId);
      const turnId = "turn";
      reply({ turn: { id: turnId } });
      const notice = (method, data) =>
        send({ method, params: { threadId, turnId, ...data } });
      notice("item/completed", {
        item: {
          id: "msg",
          type: "agentMessage",
          phase: "final_answer",
          text: role + " " + phase,
        },
      });
      notice("turn/completed", { turn: { id: turnId, status: "completed" } });
    } else reply({ userAgent: "local-test" });
  }
}

async function verify() {
  assert.ok(
    process.env.KERNEL_SOURCE,
    "Set KERNEL_SOURCE to an agent-kernel checkout",
  );
  const kernel = resolve(process.env.KERNEL_SOURCE);
  const distro = resolve(process.env.KERNEL_DIR || kernel);
  const bin = resolve(
    process.env.KERNEL_BIN ||
      join(
        distro,
        existsSync(join(distro, "bin/agent-kernel")) ? "bin" : "target/release",
        "agent-kernel",
      ),
  );
  const kit = resolve(import.meta.dirname, "..");
  const root = await mkdtemp(join(tmpdir(), "team-roles-"));
  const config = join(root, "kernel.json");
  const launches = join(root, "launches");
  const sessions = ["plan", "build", "review"];
  const room = "team_" + crypto.randomUUID() + "_";
  try {
    // Resolve both SDKs from the checkout, without changing the Kit's node_modules.
    const modules = join(root, "node_modules");
    await mkdir(join(modules, "@shiluyuan"), { recursive: true });
    for (const [name, folder] of Object.entries({
      "@shiluyuan/agent-host": join(kernel, "bindings/host"),
      "@shiluyuan/agent-kernel-client": join(kernel, "bindings/node"),
      "@shiluyuan/agent-ui-kit": kit,
      esbuild: join(kit, "node_modules/esbuild"),
      vue: join(kit, "node_modules/vue"),
    }))
      await symlink(folder, join(modules, name), "dir");
    await cp(join(kit, "examples/workspace"), join(root, "workspace"), {
      recursive: true,
    });
    await cp(join(kit, "examples/studio.mjs"), join(root, "studio.mjs"));
    await writeFile(launches, "");

    // Restart the host between phases. The thread binding must survive in SQLite.
    for (const phase of ["thread/start", "thread/resume", "denied"]) {
      const capabilities = ["stream", "native-resume"];
      if (phase !== "denied") capabilities.push("system-prompt");
      else
        console.log(
          "Expect three rejected executions without the system-prompt capability",
        );
      await writeFile(
        config,
        JSON.stringify({
          workspaces: { project: root },
          backends: {
            codex: {
              command: process.execPath,
              args: [import.meta.filename, "--peer", launches],
            },
          },
          policies: {
            default: {
              backends: ["codex"],
              workspaces: ["project"],
              capabilities,
            },
          },
        }),
      );
      const server = spawn(process.execPath, ["workspace/server.mjs"], {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          TMPDIR: root,
          PORT: "0",
          AGENT_TEMPLATE: "multi-agent",
          AGENT_FRAMEWORK: "vue",
          KERNEL_DIR: distro,
          KERNEL_BIN: bin,
          KERNEL_CONFIG: config,
          KERNEL_BACKEND: "codex",
          KERNEL_MODEL: "local-test",
          HOST_DB: join(root, "team.sqlite"),
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const exit = once(server, "exit");
      try {
        const signal = AbortSignal.timeout(25000);
        const [line] = await Promise.race([
          once(server.stdout, "data", { signal }),
          exit.then(() => [Buffer.from("")]),
        ]);
        const base = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        assert.ok(base, "Team service did not start");
        const post = (sessionId) =>
          fetch(base + "/run", {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: base },
            signal,
            body: JSON.stringify({
              sessionId,
              input: "Shared question",
              clientRequestId: phase.replace("/", "-"),
              systemPrompt: "Injected from browser",
            }),
          });
        assert.equal((await post(room + "unknown")).status, 403);
        await Promise.all(
          sessions.map(async (role) => {
            const sessionId = room + role;
            const response = await post(sessionId);
            assert.equal(response.status, 202);
            const { runId, created } = await response.json();
            assert.equal(created, true);
            for (;;) {
              const page = await fetch(
                base + "/history?sessionId=" + sessionId,
                { signal },
              ).then((res) => res.json());
              if (page.active) {
                await wait(30, undefined, { signal });
                continue;
              }
              const events = page.events.filter((e) => e.runId === runId);
              assert.doesNotMatch(
                JSON.stringify(events),
                /Injected from browser|作为(策划|工程师|评审)/,
              );
              const terminal = events.at(-1);
              assert.equal(terminal.type, "run.status");
              const replies = events
                .filter((e) => e.data.role === "assistant")
                .map((e) => e.data.text);
              if (phase === "denied") {
                assert.ok(
                  ["failed", "interrupted"].includes(terminal.data.status),
                );
                assert.deepEqual(replies, []);
              } else {
                assert.equal(terminal.data.status, "succeeded");
                assert.deepEqual(replies, [role + " " + phase]);
              }
              return;
            }
          }),
        );
        // The denied policy must block before spawning another provider.
        assert.equal(
          await readFile(launches, "utf8"),
          "started\n".repeat(phase === "thread/start" ? 3 : 6),
        );
      } finally {
        server.kill("SIGTERM");
        const [code] = await exit;
        assert.equal(code, 0);
      }
    }
    console.log(
      "PASS team server roles, isolated native resume after restart, and policy rejection before provider launch",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
