// Run with Node 24: node examples/replay.mjs react|vue [first-run.sqlite]
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { replayEvents, restoreCheckpoint } from "@shiluyuan/agent-ui-kit/core";
import { openJournal } from "./sqlite-host.mjs";

function readExecution(path) {
  const source = new DatabaseSync(path, { readOnly: true });
  const target = new DatabaseSync(":memory:");
  try {
    const last = source
      .prepare("SELECT execution,epoch FROM events ORDER BY rowid DESC LIMIT 1")
      .get();
    if (!last) throw Error("The Kernel journal has no executions");
    const facts = source
      .prepare(
        "SELECT event FROM events WHERE execution=? AND epoch=? ORDER BY rowid",
      )
      .iterate(last.execution, last.epoch);
    const journal = openJournal(target);
    let sessionId;
    for (const row of facts) {
      const fact = JSON.parse(row.event);
      if (!sessionId) sessionId = fact.sessionId;
      if (fact.sessionId !== sessionId)
        throw Error("Inconsistent session identity");
      journal.commitFact(fact);
    }
    return restoreCheckpoint(sessionId, journal.snapshot(sessionId).checkpoint);
  } finally {
    source.close();
    target.close();
  }
}

const [framework, database] = process.argv.slice(2);
if (!["react", "vue"].includes(framework))
  throw Error("Usage: node examples/replay.mjs react|vue [first-run.sqlite]");
async function sample() {
  const file = new URL("../docs/examples/conversation.jsonl", import.meta.url);
  const events = (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  return replayEvents(events[0].sessionId, events);
}
const state = database ? readExecution(database) : await sample();

if (framework === "react") {
  const { createElement: h } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AgentUI, Conversation } = await import(
    "@shiluyuan/agent-ui-kit/react"
  );
  console.log(
    renderToStaticMarkup(
      h(AgentUI, { preset: "compact" }, h(Conversation, { state })),
    ),
  );
} else {
  const { createSSRApp, h } = await import("vue");
  const { renderToString } = await import("vue/server-renderer");
  const { AgentUI, useTimeline, ApprovalCard, InteractionCard, ArtifactCard } =
    await import("@shiluyuan/agent-ui-kit/vue");
  const Transcript = {
    setup() {
      const view = useTimeline(state);
      return () =>
        view.value.rows.map((row) => {
          const e = row.entry,
            props = { entry: e, sessionId: state.sessionId, key: row.key };
          if (e.kind === "approval") return h(ApprovalCard, props);
          if (e.kind === "interaction") return h(InteractionCard, props);
          if (e.kind === "artifact") return h(ArtifactCard, props);
          return h("p", { key: row.key }, e.text);
        });
    },
  };
  console.log(
    await renderToString(
      createSSRApp({
        render: () =>
          h(
            AgentUI,
            {
              preset: "compact",
              display: { entries: ["message", "artifact"] },
            },
            () => h(Transcript),
          ),
      }),
    ),
  );
}
