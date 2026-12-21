import { randomUUID } from "node:crypto";
import { reviseTextArtifact } from "@shiluyuan/agent-ui-kit/core";
import { projectAgUiRun } from "@shiluyuan/agent-ui-kit/adapters/ag-ui";
import { question, dataset } from "./model.mjs";

// A local workspace may be opened under several conversation IDs.
// Only approved notes and published files cross the conversation boundary.
export function openWorkspace({
  host,
  scope,
  store,
  preferences,
  preferencesPath,
  provider,
  invoke,
  key,
  durable,
  now = Date.now,
}) {
  const {
    TurnConflict,
    requireCapabilities,
    resolveCapabilities,
    modelStep,
    memoryBank,
  } = host;
  const identity = { org: "solo", subject: scope.ownerId, scope: "user" };
  const tool = { kind: "tool", id: "select_period" };
  const toolScope = {
    botId: scope.agentId,
    conversationId: scope.threadId,
    mode: "chat",
  };
  const space = { ...scope, threadId: "shared:reports" };
  const bank = memoryBank(store, space, { now });
  const read = () => store.checkpoint(scope, "session");
  const update = (revision, fn) =>
    store.commitCheckpoint(scope, "session", revision, fn);
  if (!read().revision) {
    try {
      update(0, () => {
        store.saveState(scope, 0, { date: "2026-06-01" });
        return {
          stage: "idle",
          events: [],
          enabled: true,
          generation: 1,
          timings: { modelMs: [] },
        };
      });
    } catch (e) {
      if (!(e instanceof TurnConflict) || !read().revision) throw e;
    }
  }
  function catalog(v) {
    return resolveCapabilities({
      scope: toolScope,
      version: String(v.generation),
      items: [
        {
          ...tool,
          label: "选择统计日期",
          issues: v.enabled
            ? []
            : [
                {
                  state: "disabled",
                  code: "DISABLED",
                  message: "本次演练已停用此工具",
                },
              ],
        },
      ],
    });
  }
  function admit(v, revision) {
    requireCapabilities(catalog(v), {
      scope: toolScope,
      revision,
      selected: [tool],
    });
  }
  function append(v, drafts) {
    for (const draft of drafts) {
      const sequence = v.events.length + 1;
      v.events.push({
        ...draft,
        id: "e" + sequence,
        sequence,
        createdAt: new Date(now()).toISOString(),
        version: 1,
        sessionId: "demo",
      });
    }
  }
  function files() {
    return store.checkpoint(space, "files").value ?? [];
  }
  function history(id) {
    return store.checkpoint(space, "file:" + id).value ?? [];
  }
  function publish(result, text) {
    const index = store.checkpoint(space, "files");
    const additions = [
      { name: result.date + " · 受理报告", text },
      {
        name: result.date + " · 渠道明细",
        text: [
          "渠道,受理工单量",
          ...result.values.map((n, i) => ["在线", "电话", "邮件"][i] + "," + n),
        ].join("\n"),
      },
    ].map(({ name, text }) => {
      const id = randomUUID();
      store.commitCheckpoint(space, "file:" + id, 0, () => [
        { version: 1, text },
      ]);
      return { id, name };
    });
    store.commitCheckpoint(space, "files", index.revision, (old) => [
      ...additions,
      ...(old ?? []),
    ]);
    return additions[0].id;
  }
  function revise(v, body) {
    const id = body.documentId ?? v.primary;
    if (!files().some((f) => f.id === id)) throw Error("Unknown file");
    const row = store.checkpoint(space, "file:" + id);
    const receipt = reviseTextArtifact(row.value, body);
    if (receipt.history.length > 50) throw Error("Revision limit");
    if (receipt.status === "saved") {
      try {
        store.commitCheckpoint(
          space,
          "file:" + id,
          row.revision,
          () => receipt.history,
        );
      } catch (e) {
        if (e instanceof TurnConflict)
          return { status: "conflict", history: history(id) };
        throw e;
      }
    }
    return receipt;
  }
  const step = (stage) => modelStep(store, scope, stage, { now });
  async function view() {
    const v = read().value;
    const active = ["one", "two"].includes(v.stage)
      ? step(v.stage).status()
      : null;
    const working = active?.kind === "running";
    const recovery =
      active && !working
        ? {
            ...active,
            stage: v.stage,
            remainingMs: Math.max(0, (active.retryAt ?? 0) - now()),
          }
        : null;
    return {
      question,
      model: scope.provider,
      capabilities: {
        tools: { supported: true, clientProvided: true },
        state: { snapshots: true, memory: true },
        reasoning: { supported: false },
      },
      history: v.primary ? history(v.primary) : [],
      primary: v.primary,
      files: files(),
      durable,
      memory: bank.list(),
      recalled: await bank.recall(question, 3),
      timings: v.timings,
      working,
      recovery,
      started: v.stage !== "idle",
      catalog: catalog(v),
      preferences: preferences.read(identity),
      persistent: preferencesPath !== ":memory:",
      events: v.events,
      finished: v.stage === "done",
      state: store.loadState(scope),
      result: v.result,
      pending: v.stage === "waiting" ? store.pending(scope, "one").pending : [],
    };
  }

  // The turn, UI event journal and both documents commit with the model receipt.
  async function execute(revision, attempt, confirmUncertain = false) {
    const { value: v, revision: head } = read();
    if (head !== revision || !["one", "two"].includes(v.stage))
      throw new TurnConflict("Phase changed");
    const { stage } = v;
    admit(v, v.policy);
    const input =
      stage === "two"
        ? store.prepare(scope, "one", "two", v.version).input
        : null;
    const start = performance.now();
    await step(stage).run({
      revision: attempt,
      confirmUncertain,
      invoke: () =>
        invoke(scope, stage, () =>
          input
            ? provider.finish(input)
            : provider.start(scope.threadId, "one"),
        ),
      commit(turn) {
        const drafts = projectAgUiRun(turn.events, { requestRunId: stage });
        update(head, (session) => {
          const recorded = store.record(scope, turn);
          if (key && !v.cancelled)
            session.timings.modelMs.push(performance.now() - start);
          append(session, drafts);
          if (stage === "one") {
            if (recorded.pending.length !== 1) throw Error("Missing tool");
            session.stage = "waiting";
            session.waitingSince = now();
          } else {
            session.stage = "done";
            session.result = v.cancelled ? null : dataset(input.state.date);
            if (session.result)
              session.primary = publish(
                session.result,
                session.result.date +
                  " 共受理 " +
                  turn.messages.at(-1).content +
                  " 件工单。",
              );
          }
          return session;
        });
      },
    });
    return view();
  }

  async function dispatch(op, body) {
    if (op === "view") return view();
    const { value: v, revision } = read();
    if (op === "file") {
      const file = files().find((f) => f.id === body.id);
      if (!file) throw Error("Unknown file");
      return { ...file, history: history(file.id) };
    }
    if (op === "revise") return revise(v, body);
    if (op === "memory") {
      await bank.change(body.revision, body.change);
      return { memory: bank.list(), recalled: await bank.recall(question, 3) };
    }
    if (op === "preferences") {
      preferences.commit(identity, body.revision, { value: body.value });
      return view();
    }
    if (op === "configure") {
      if (
        v.stage !== "idle" ||
        typeof body.enabled !== "boolean" ||
        body.revision !== catalog(v).revision
      )
        throw new TurnConflict("Policy changed");
      update(revision, (old) => ({
        ...old,
        enabled: body.enabled,
        generation: old.generation + 1,
      }));
      return view();
    }
    if (op === "state") {
      if (v.stage !== "waiting") throw new TurnConflict("Not waiting");
      return store.saveState(scope, body.version, body.value);
    }
    if (op === "start") {
      if (v.stage !== "idle") return view();
      admit(v, body.revision);
      const started = update(revision, (old) => ({
        ...old,
        policy: body.revision,
        stage: "one",
      }));
      return execute(started.revision, 0);
    }
    if (op === "retry") {
      if (v.stage !== body.stage || !Number.isSafeInteger(body.attempt))
        throw new TurnConflict("Invalid retry");
      return execute(revision, body.attempt, body.confirmUncertain === true);
    }
    if (op !== "answer") throw Error("Invalid action");
    if (v.stage === "done" || v.stage === "two") return view();
    if (v.stage !== "waiting") throw new TurnConflict("Not waiting");
    admit(v, body.revision);
    const submitted = update(revision, (session) => {
      const state = store.loadState(scope);
      if (body.version !== state.version)
        throw new TurnConflict("Refresh the state");
      const date = state.value.date;
      const [first] = store.pending(scope, "one").pending;
      if (
        body.id !== first.id ||
        !(
          body.status === "cancelled" ||
          (body.status === "resolved" && body.date === date)
        )
      )
        throw Error("Invalid response");
      const start = performance.now();
      const cancelled = body.status === "cancelled";
      // This particular tool is a pure local calculation. External writes
      // instead use executeTool and read-only receipt lookup outside SQLite.
      const answer = {
        id: first.id,
        kind: "tool",
        status: body.status,
        ...(cancelled
          ? {}
          : {
              claim: store.claim(scope, "one", first.id).claim,
              content: JSON.stringify(dataset(date)),
            }),
      };
      store.answer(scope, "one", answer);
      const reservation = store.prepare(scope, "one", "two", body.version);
      if (!reservation.fresh) throw new TurnConflict("Already reserved");
      append(session, [
        {
          runId: "one",
          type: "tool.completed",
          data: {
            callId: first.id,
            status: cancelled ? "cancelled" : "succeeded",
            ...(cancelled ? {} : { output: dataset(date) }),
          },
        },
      ]);
      session.timings.userWaitMs = Math.max(0, now() - session.waitingSince);
      session.timings.toolMs = performance.now() - start;
      return { ...session, stage: "two", version: body.version, cancelled };
    });
    return execute(submitted.revision, 0);
  }
  return dispatch;
}
