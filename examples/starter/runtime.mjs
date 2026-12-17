// Host-only code. The browser cannot choose a command, policy, model or workspace.
import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { projectKernelEvent } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { openJournal } from "../sqlite-host.mjs";

// A malformed provider reply must not leave the durable request running.
function validAnswer(text) {
  return (
    text.length <= 1048576 &&
    text.trim().length > 0 &&
    text.isWellFormed() &&
    !text.includes("\0")
  );
}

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

  let store, goChat, providerFailure;
  if (env.AGENT_SINGLE_DIR) {
    const [
      { openSingleAgent, openGoChat, isOpenCodeGo },
      { createSessionContext, createProviderCircuit, classifyProviderFailure },
    ] = await Promise.all([
      import("@shiluyuan/agent-host"),
      import("@shiluyuan/agent-kernel-client"),
    ]);
    if (
      backend === "dsh" &&
      env.DSH_OPENAI_BASE_URL &&
      isOpenCodeGo(new URL(env.DSH_OPENAI_BASE_URL))
    ) {
      const circuit = createProviderCircuit();
      if (!env.DSH_OPENAI_API_KEY || !env.KERNEL_MODEL)
        throw Error("Missing Go model or credential");
      goChat = (sessionId, signal) =>
        openGoChat({
          sessionId,
          signal,
          circuit,
          deferUntil: store.deferUntil,
          classify: classifyProviderFailure,
          baseUrl: env.DSH_OPENAI_BASE_URL,
          credential: env.DSH_OPENAI_API_KEY,
          model: env.KERNEL_MODEL,
        });
    }
    const destination = resolve(env.AGENT_SINGLE_DIR);
    await mkdir(destination, { recursive: true, mode: 0o700 });
    // A demo must never silently promote echo history to a paid endpoint.
    const identity = echo
      ? "echo"
      : createHash("sha256")
          .update(
            JSON.stringify([
              backend,
              env.KERNEL_MODEL ?? null,
              env.AGENT_PROFILE ?? null,
              env.DSH_OPENAI_BASE_URL ??
                env.DSH_BASE_URL ??
                env.ANTHROPIC_BASE_URL ??
                null,
            ]),
          )
          .update(await readFile(config))
          .digest("hex");
    store = openSingleAgent({
      filename: join(destination, identity + ".sqlite"),
      identity,
      createSessionContext,
    });
  }
  let db, journal, sessionId, nativeSessionId, active;
  function restore(view) {
    db?.close();
    db = new DatabaseSync(":memory:");
    journal = openJournal(db);
    sessionId = view?.sessionId ?? randomUUID();
    nativeSessionId = undefined;
    for (const turn of view?.turns ?? []) {
      const publish = (type, data) =>
        journal.publish(sessionId, { type, data, runId: turn.id });
      publish("run.started", { engine: echo ? "echo" : backend });
      publish("message.completed", {
        role: "user",
        text: turn.input,
        messageId: turn.id + "-user",
      });
      if (turn.answer)
        publish("message.completed", {
          role: "assistant",
          text: turn.answer,
          messageId: turn.id + "-reply",
        });
      publish("run.status", { status: turn.status });
    }
  }
  restore(store?.snapshot());
  function change(scope, action) {
    if (active) throw Error("Run in progress");
    if (!store && action?.type !== "new") throw Error("No durable store");
    restore(store?.change(scope, action));
    providerFailure = undefined;
  }
  function admit(body) {
    if (!store) return randomUUID();
    const claim = store.begin(body, body.request, body.input.trim());
    if (!claim.created)
      throw Object.assign(Error("Duplicate submission"), { code: "CONFLICT" });
    return claim.id;
  }
  async function run(input, emit, signal, runId = randomUUID()) {
    if (active) throw Error("Run in progress");
    let answer = "",
      finalStatus = "interrupted";
    const publish = (type, data) =>
      emit(journal.publish(sessionId, { runId, type, data }));
    let client,
      bound,
      ended = false;
    const cancel = () => {
      void client?.cancel().catch(() => {});
    };
    let route;
    providerFailure = undefined;
    active = { cancel, runId };
    signal.addEventListener("abort", cancel);
    try {
      publish("run.started", { engine: echo ? "echo" : backend });
      publish("message.completed", {
        messageId: randomUUID(),
        role: "user",
        text: input,
      });
      route = await goChat?.(sessionId, signal);
      client = await createKernelClient({
        binary,
        config,
        env: echo ? {} : route ? { ...env, ...route.env } : env,
        commitEvent(fact) {
          if (fact.type === "runtime.session_bound")
            bound = fact.data.nativeSessionId;
          if (
            ["approval.requested", "interaction.requested"].includes(fact.type)
          )
            cancel();
          if (fact.type === "run.closed") {
            const [status] = projectKernelEvent(fact);
            if (!store) publish(status.type, status.data);
            ended = !store;
          } else if (
            ["message.delta", "message.completed"].includes(fact.type) &&
            fact.data.role === "assistant" &&
            fact.data.phase !== "commentary"
          ) {
            // Expose assistant text only. Treat it as untrusted, even in a local demo.
            const { messageId, text } = fact.data;
            if (fact.type === "message.completed" && typeof text === "string")
              answer = text;
            if (typeof text === "string")
              publish(fact.type, { messageId, text, role: "assistant" });
          }
        },
      });
      signal.throwIfAborted();
      const spec = {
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
        requiredCapabilities:
          echo || store ? ["stream"] : ["stream", "native-resume"],
        ...(nativeSessionId ? { nativeSessionId } : {}),
      };
      const execution =
        store && !echo
          ? (await store.prepare(runId, spec, { signal })).execution
          : spec;
      signal.throwIfAborted();
      await client.start(execution);
      if (signal.aborted) cancel();
      const { data } = await client.completion;
      if (
        data.outcome === "succeeded" &&
        data.cleanup === "confirmed" &&
        !echo &&
        !store
      )
        nativeSessionId = bound;
      finalStatus =
        data.cleanup !== "confirmed"
          ? "interrupted"
          : signal.aborted
            ? "cancelled"
            : data.outcome === "succeeded" && !validAnswer(answer)
              ? "failed"
              : data.outcome;
      return store ? finalStatus : data.outcome;
    } finally {
      signal.removeEventListener("abort", cancel);
      try {
        await client?.close();
      } finally {
        if (route) {
          providerFailure = route.failure();
          await route.close();
        }
        active = undefined;
        if (store) {
          if (signal.aborted) finalStatus = "cancelled";
          if (
            !["succeeded", "failed", "cancelled", "interrupted"].includes(
              finalStatus,
            )
          )
            finalStatus = "interrupted";
          store.finish(runId, finalStatus, answer);
          publish("run.status", { status: finalStatus });
          restore(store.snapshot());
        } else if (!ended)
          publish("run.status", {
            status: signal.aborted ? "cancelled" : "failed",
          });
      }
    }
  }
  return {
    reset: () => change(null, { type: "new" }),
    durable: Boolean(store),
    change,
    admit,
    run,
    get busy() {
      return Boolean(active);
    },
    snapshot: () => ({
      backend: echo ? "echo" : backend,
      sessionId,
      busy: Boolean(active),
      single: store?.snapshot(),
      providerFailure,
      checkpoint: journal.snapshot(sessionId).checkpoint,
    }),
    cancel: () => active?.cancel(),
    async close() {
      store?.close();
      db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
