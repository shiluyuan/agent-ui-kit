import assert from "node:assert/strict";
import test from "node:test";
import {
  applyEvents, buildRunForest, createCheckpoint, pendingEntries, replayEvents, restoreCheckpoint,
} from "../dist/core/index.js";
import { id, seal } from "./support/scenario.mjs";

test("late parents and missing parents preserve sibling order after restore", () => {
  const state = replayEvents(id, seal([
    ["run.started", { parentRunId: "root" }, "one"],
    ["run.started", { parentRunId: "gone" }, "orphan"],
    ["run.started", {}, "root"],
    ["run.started", { parentRunId: "root" }, "two"],
  ]));
  for (const s of [state, restoreCheckpoint(id, createCheckpoint(state))]) {
    const tree = buildRunForest(s);
    assert.deepEqual(tree.map(b => b.run.id), ["orphan", "root"]);
    assert.deepEqual(tree[1].children.map(b => b.run.id), ["one", "two"]);
  }
});

for (const kind of ["approval", "interaction"]) {
  const approval = kind === "approval";
  const request = approval ? {
    options: [{ id: "yes", label: "Yes", scope: "once", effect: "allow" }],
  } : {
    questions: [{ id: "q", kind: "text", prompt: "Why?", required: true }],
  };
  const continuation = { originRunId: "first", key: "key-a" };
  const base = { requestId: "same", continuation };
  for (const expired of [true, false]) {
    const type = kind + (expired ? ".expired" : approval ? ".resolved" : ".answered");
    test(type + " cannot consume another continuation", () => {
      const [start, end] = seal([
        [kind + ".requested", { ...base, title: "Choose", ...request }, null],
        [type, { ...base, ...(expired ? { reason: "timeout" } :
          approval ? { optionId: "yes" } : { answers: { q: "ok" } }) }, null],
      ]);
      const s = replayEvents(id, [start]);
      const state = restoreCheckpoint(id, createCheckpoint(s));
      for (const change of [{ key: "key-b" }, { originRunId: "second" }]) {
        const wrong = { ...end, data: { ...end.data, continuation: { ...continuation, ...change } } };
        assert.throws(() => applyEvents(state, [wrong]), /continuation/);
        assert.equal(pendingEntries(state).length, 1);
      }
      assert.equal(pendingEntries(applyEvents(state, [end])).length, 0);
    });
  }
}
