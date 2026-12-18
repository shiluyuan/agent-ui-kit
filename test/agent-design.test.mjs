import test from "node:test";
import assert from "node:assert/strict";
import {
  createAgentDesign,
  exportAgentDesign,
  importAgentDesign,
  resolveAgentDesign,
  uiEventProfiles,
} from "@shiluyuan/agent-ui-kit/core";

test("independent designs merge overrides in order and replace event sets", () => {
  const base = createAgentDesign();
  const settings = createAgentDesign(
    base,
    {
      metrics: { fontSizeBody: 15, processSize: 12.5 },
      behavior: { showDetails: false },
    },
    { events: uiEventProfiles.assistant, metrics: { fontSizeBody: 13 } },
    { metrics: { processSize: 11.9 }, behavior: { showDuration: false } },
  );
  const profile = resolveAgentDesign(settings);
  assert.deepEqual(profile.events, uiEventProfiles.assistant);
  assert.equal(profile.ui.tokens.processSize, 11.9);
  assert.equal(profile.ui.typography.fontSizeBody, 13);
  assert.equal(profile.process.showDetails, false);
  assert.equal(profile.process.showDuration, false);
  assert.equal(profile.evidence.enabled, true);
  assert.deepEqual(base, createAgentDesign());
  assert.deepEqual(
    resolveAgentDesign(createAgentDesign(base, { events: [] })).ui.display
      .entries,
    [],
  );
  assert.equal(
    resolveAgentDesign(
      createAgentDesign(base, { events: ["message.completed"] }),
    ).evidence.enabled,
    false,
  );
  assert.deepEqual(
    ["workbench", "assistant", "sidebar", "coding"].map(
      (k) => createAgentDesign(k).events.length,
    ),
    [30, 20, 10, 32],
  );
});
test("versioned design roundtrip has a closed schema and never carries content", () => {
  const base = createAgentDesign("workbench", {
    colors: { accentColor: "#718092" },
  });
  assert.deepEqual(importAgentDesign(exportAgentDesign(base)), base);
  const json = JSON.stringify(base);
  for (const change of [
    { version: 0 },
    { version: 2 },
    { layout: "x" },
    { variant: "x" },
    { events: ["tool.invalid"] },
    { events: ["run.status", "run.status"] },
    { events: undefined },
    { events: null },
    { metrics: { ...base.metrics, processSize: 1 } },
    { metrics: { ...base.metrics, processLeading: 1.521 } },
    { colors: { ...base.colors, accentColor: "url(file)" } },
    { behavior: { ...base.behavior, showDuration: 0 } },
    { behavior: { ...base.behavior, secret: "x" } },
    { notice: "data" },
    { metrics: null },
  ])
    assert.throws(() =>
      importAgentDesign(JSON.stringify({ ...base, ...change })),
    );
  assert.throws(() =>
    importAgentDesign(json.replace('{"version"', '{"__proto__":{},"version"')),
  );
  assert.throws(() => importAgentDesign(" ".repeat(32769)));
  assert.throws(() => exportAgentDesign({ ...base, messages: [] }));
  assert.throws(() =>
    createAgentDesign(base, { metrics: { processSize: NaN } }),
  );
  assert.throws(() => createAgentDesign("missing"));
  assert.equal(exportAgentDesign(base).includes("risk:v1"), false);
});
