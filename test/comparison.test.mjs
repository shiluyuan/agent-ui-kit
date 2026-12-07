import test from "node:test";
import assert from "node:assert/strict";
import {
  createCardCatalog,
  artifactComparisonCard,
  readArtifactComparison,
  createConversation,
  applyEvents,
  createCheckpoint,
  restoreCheckpoint,
} from "@shiluyuan/agent-ui-kit/core";
const def = artifactComparisonCard({
  artifactId: "a",
  title: "Report",
  versions: [1, 2, 4],
});
const catalog = createCardCatalog([def]);
const input = { from: 2, to: 4, changes: ["New appendix"] };
const snapshot = { entityId: "card", runId: null, revision: 1, phase: "ready" };
const project = (data, context = snapshot) =>
  catalog.project(def.name, data, context);
test("the enabled card schema and model instructions agree; unauthorized revisions and fields are rejected", () => {
  assert.deepEqual(
    catalog.tools[0].inputSchema.properties.from.enum,
    [1, 2, 4],
  );
  assert.deepEqual(
    JSON.parse(catalog.instructions.split("\n")[1]),
    catalog.tools[0],
  );
  assert.equal(createCardCatalog([]).instructions, "");
  assert.throws(() => createCardCatalog([]).project(def.name, input, snapshot));
  assert.throws(() => createCardCatalog([def, def]));
  for (const bad of [
    {},
    { ...input, from: 3 },
    { ...input, to: 2 },
    { ...input, from: 4, to: 1 },
    { ...input, action: "delete" },
    { ...input, changes: [""] },
    { ...input, changes: Array(13).fill("long") },
    { ...input, artifactId: "other" },
  ])
    assert.throws(() => project(bad));
  assert.throws(() => project(input, { ...snapshot, revision: 0 }));
  assert.equal(project(input).data.payload.artifactId, "a");
});
test("draft, ready, replay and fallback use one stable card", () => {
  const frame = (draft, seq) => ({
    ...draft,
    version: 1,
    id: String(seq),
    sessionId: "s",
    sequence: seq,
    createdAt: "2026-12-01T00:00:00Z",
  });
  const draft = frame(project({ from: 2 }, { ...snapshot, phase: "draft" }), 1),
    final = frame(project(input, { ...snapshot, revision: 2 }), 2);
  const first = applyEvents(createConversation("s"), [draft]);
  const result = applyEvents(restoreCheckpoint("s", createCheckpoint(first)), [
    final,
  ]);
  assert.equal(result.entries.size, 1);
  const e = [...result.entries.values()][0];
  assert.deepEqual(readArtifactComparison(e), {
    ...input,
    artifactId: "a",
    title: "Report",
    ready: true,
  });
  assert.match(e.value.fallback, /v2 → v4\nNew appendix/);
  assert.equal(
    readArtifactComparison({
      ...e,
      value: { ...e.value, kind: "version-comparison.v2" },
    }),
    undefined,
  );
  assert.equal(
    readArtifactComparison({
      ...e,
      value: { ...e.value, payload: { ...e.value.payload, to: -1 } },
    }),
    undefined,
  );
  assert.deepEqual(applyEvents(result, [final]).entries, result.entries);
});
