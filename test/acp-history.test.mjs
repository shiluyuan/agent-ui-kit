import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEvents, restoreCheckpoint } from "@shiluyuan/agent-ui-kit/core";
import { recoverLegacyAcpCheckpoint } from "@shiluyuan/agent-ui-kit/adapters/kernel";
import { openJournal } from "../examples/sqlite-host.mjs";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
const identity = { executionId: "x", epoch: "one", runId: "r" };
const tool = { callId: "t", name: "Reading" };
const initial = { path: "note.md" };
function record(j, scenario) {
  const facts = [],
    events = [];
  function append(type, data) {
    const fact = {
      eventVersion: 1,
      ...identity,
      sessionId: "s",
      scope: "run",
      runtimeSequence: String(facts.length + 1),
      type,
      data,
    };
    facts.push(fact);
    events.push(...j.commitFact(fact));
  }
  append("execution.prepared", { backend: "acp-v1" });
  if (scenario !== "late-first")
    append("tool.input.ready", { ...tool, input: initial });
  append("tool.started", tool);
  if (["repeat", "change", "late-first"].includes(scenario))
    append("tool.input.ready", {
      ...tool,
      input: scenario === "repeat" ? initial : { path: "changed.md" },
    });
  const end = {
    ...tool,
    name: scenario === "title" ? "Read note.md" : tool.name,
    status: "succeeded",
    output: "OK",
  };
  append("tool.completed", end);
  if (scenario === "duplicate" || scenario === "conflict")
    append("tool.completed", {
      ...end,
      output: scenario === "duplicate" ? "OK" : "unexpected",
    });
  append("run.closed", { outcome: "succeeded", cleanup: "confirmed" });
  return { events, source: { ...identity, facts } };
}
for (const scenario of [
  "title",
  "repeat",
  "change",
  "late-first",
  "duplicate",
]) {
  test(
    "closed ACP restore after restart: " + scenario,
    { skip: !DatabaseSync },
    (t) => {
      const dir = mkdtempSync(join(tmpdir(), "kit-replay-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const path = join(dir, "db");
      const writer = new DatabaseSync(path);
      const j = openJournal(writer);
      const { events } = record(j, scenario);
      assert.throws(
        () => j.snapshot("s"),
        /Late tool|identity changed|already closed/,
      );
      writer.close();
      const db = new DatabaseSync(path);
      t.after(() => db.close());
      const reader = openJournal(db);
      const changes = () => db.prepare("SELECT total_changes() AS n").get().n;
      const before = changes();
      const { checkpoint, observations, cursor } = reader.readLegacyAcpSnapshot(
        "s",
        [identity],
      );
      assert.equal(before, changes());
      assert.equal(cursor, String(events.length));
      assert.deepEqual(
        observations.map((o) => o.kind),
        [
          scenario === "title"
            ? "display-title"
            : scenario === "duplicate"
              ? "repeated-end"
              : "late-input",
        ],
      );
      const state = restoreCheckpoint("s", checkpoint);
      assert.equal(state.runs.get("r").status, "succeeded");
      assert.equal(state.entries.size, 1);
      const [item] = state.entries.values();
      assert.equal(item.name, tool.name);
      assert.equal(item.output, "OK");
      assert.deepEqual(
        item.input,
        scenario === "late-first" ? undefined : initial,
      );
      assert.equal(applyEvents(state, events).entries.size, 1);
      assert.deepEqual(reader.readPage("s").events, events);
      assert.throws(
        () => reader.snapshot("s"),
        /Late tool|identity changed|already closed/,
      );
      assert.throws(
        () =>
          reader.readLegacyAcpSnapshot("s", [{ ...identity, epoch: "other" }]),
        /Unverified/,
      );
    },
  );
}
test(
  "history repair requires complete, matching, authorized ACP evidence",
  { skip: !DatabaseSync },
  (t) => {
    for (const scenario of ["title", "conflict"]) {
      const db = new DatabaseSync(":memory:");
      t.after(() => db.close());
      const { events, source } = record(openJournal(db), scenario);
      const fail = (ev, sources) =>
        assert.throws(
          () => recoverLegacyAcpCheckpoint("s", ev, sources),
          /Unverified/,
        );
      if (scenario === "conflict") {
        fail(events, [source]);
        continue;
      }
      fail(events, [source, source]);
      fail(events.slice(0, -1), [source]);
      fail(
        [
          ...events.slice(0, -2),
          { ...events.at(-1), sequence: events.length - 1 },
        ],
        [source],
      );
      const changed = structuredClone(events);
      changed.at(-2).data.output = "replaced";
      fail(changed, [source]);
      for (const mutate of [
        (a) => (a[0].data.backend = "other"),
        (a) => (a[1].executionId = "other"),
        (a) => (a[1].sessionId = "other"),
        (a) => (a[1].runId = "other"),
        (a) => a.splice(1, 1),
        (a) => a.pop(),
        (a) => (a.at(-1).data.cleanup = "unconfirmed"),
        (a) => (a.at(-1).data.outcome = "failed"),
      ]) {
        const bad = structuredClone(source);
        mutate(bad.facts);
        fail(events, [bad]);
      }
      assert.throws(
        () => recoverLegacyAcpCheckpoint("s", events, []),
        /identity changed/,
      );
    }
  },
);
