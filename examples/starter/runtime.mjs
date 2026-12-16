// Host-only code. The browser cannot choose a command, policy, model or workspace.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { openJournal } from "../sqlite-host.mjs";

export async function createRuntime(env = process.env) {
  if (!env.KERNEL_DIR)
    throw Error("Set KERNEL_DIR to the extracted Kernel directory.");
  const root = resolve(env.KERNEL_DIR);
  const binary = env.KERNEL_BIN
    ? resolve(env.KERNEL_BIN)
    : join(
        root,
        existsSync(join(root, "bin/agent-kernel")) ? "bin" : "target/release",
        "agent-kernel",
      );
  if (!existsSync(binary))
    throw Error("Missing Kernel binary. Check KERNEL_DIR or KERNEL_BIN.");
  const { createKernelClient } = await import(
    pathToFileURL(join(root, "bindings/node/index.mjs"))
  );
  const backend = env.KERNEL_BACKEND || "bridge-v1";
  const echo = backend === "bridge-v1";
  if (
    !echo &&
    (!["codex", "claude", "dsh"].includes(backend) || !env.KERNEL_CONFIG)
  )
    throw Error(
      "For codex, claude or dsh set KERNEL_CONFIG to the host's private config.",
    );
  if (echo && env.KERNEL_CONFIG)
    throw Error("Select KERNEL_BACKEND for a custom config.");
  if (!echo && !existsSync(resolve(env.KERNEL_CONFIG)))
    throw Error("Missing KERNEL_CONFIG");
  const dir = await mkdtemp(join(tmpdir(), "agent-starter-"));
  const config = echo ? join(dir, "kernel.json") : resolve(env.KERNEL_CONFIG);
  if (echo)
    await writeFile(
      config,
      JSON.stringify({
        workspaces: { project: dir },
        backends: {},
        policies: {
          default: {
            workspaces: ["project"],
            backends: [backend],
            bridgeAgents: ["echo"],
            capabilities: ["stream"],
          },
        },
        bridgeAgents: {
          echo: {
            program: {
              command: process.execPath,
              args: [join(root, "examples/echo-bridge.mjs")],
            },
            capabilities: ["stream"],
          },
        },
      }),
      { mode: 0o600 },
    );

  // One local session. Resetting replaces all in-memory state, including the native ID.
  let db, journal, sessionId, nativeSessionId, active;
  function reset() {
    if (active) throw Error("Run in progress");
    db?.close();
    db = new DatabaseSync(":memory:");
    journal = openJournal(db);
    sessionId = randomUUID();
    nativeSessionId = undefined;
  }
  reset();

  async function run(input, emit, signal) {
    if (active) throw Error("Run in progress");
    const runId = randomUUID();
    const publish = (type, data) =>
      emit(journal.publish(sessionId, { runId, type, data }));
    let client,
      bound,
      ended = false;
    const cancel = () => {
      void client?.cancel().catch(() => {});
    };
    active = { cancel };
    signal.addEventListener("abort", cancel);
    try {
      publish("run.started", { engine: echo ? "echo" : backend });
      publish("message.completed", {
        messageId: randomUUID(),
        role: "user",
        text: input,
      });
      client = await createKernelClient({
        binary,
        config,
        env: echo ? {} : env,
        commitEvent(fact) {
          if (fact.type === "runtime.session_bound")
            bound = fact.data.nativeSessionId;
          if (
            ["approval.requested", "interaction.requested"].includes(fact.type)
          )
            cancel();
          if (fact.type === "run.closed") {
            const [status] = projectKernelEvent(fact);
            publish(status.type, status.data);
            ended = true;
          } else if (
            ["message.delta", "message.completed"].includes(fact.type) &&
            fact.data.role === "assistant" &&
            fact.data.phase !== "commentary"
          ) {
            // Expose assistant text only. Treat it as untrusted, even in a local demo.
            const { messageId, text } = fact.data;
            if (typeof text === "string")
              publish(fact.type, { messageId, text, role: "assistant" });
          }
        },
      });
      signal.throwIfAborted();
      await client.start({
        backend,
        ...(echo
          ? { agentRef: "echo" }
          : { model: env.KERNEL_MODEL || undefined }),
        sessionId,
        runId,
        executionId: randomUUID(),
        epoch: "1",
        input,
        workspaceRef: "project",
        policyRef: "default",
        requiredCapabilities: echo ? ["stream"] : ["stream", "native-resume"],
        ...(nativeSessionId ? { nativeSessionId } : {}),
      });
      if (signal.aborted) cancel();
      const { data } = await client.completion;
      if (data.outcome === "succeeded" && data.cleanup === "confirmed" && !echo)
        nativeSessionId = bound;
      return data.outcome;
    } finally {
      signal.removeEventListener("abort", cancel);
      try {
        await client?.close();
      } finally {
        active = undefined;
        if (!ended)
          publish("run.status", {
            status: signal.aborted ? "cancelled" : "failed",
          });
      }
    }
  }
  return {
    reset,
    run,
    get busy() {
      return Boolean(active);
    },
    snapshot: () => ({
      backend: echo ? "echo" : backend,
      sessionId,
      busy: Boolean(active),
      checkpoint: journal.snapshot(sessionId).checkpoint,
    }),
    cancel: () => active?.cancel(),
    async close() {
      db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
