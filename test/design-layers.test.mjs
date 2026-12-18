import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveDesignLayers,
  createAgentDesign,
  importAgentDesign,
  exportAgentDesign,
  createDesignClient,
  DesignRevisionConflict,
} from "@shiluyuan/agent-ui-kit/core";
test("design precedence, ordered subset, policy and no arbitrary fields", () => {
  const model = resolveDesignLayers(
    "workbench",
    {
      product: { components: ["sql", "chart"], metrics: { fontSizeBody: 13 } },
      agent: { metrics: { fontSizeBody: 15 } },
      session: { metrics: { fontSizeBody: 16 } },
      user: { metrics: { fontSizeBody: 17, tableSize: 14 } },
    },
    { values: { metrics: { tableSize: 12 } }, locks: ["metrics.tableSize"] },
  );
  assert.equal(model.design.metrics.fontSizeBody, 17);
  assert.equal(model.design.metrics.tableSize, 12);
  assert.equal(model.sources["metrics.fontSizeBody"], "user");
  assert.deepEqual(model.ignored, [
    { scope: "user", path: "metrics.tableSize" },
  ]);
  assert.deepEqual(
    importAgentDesign(exportAgentDesign(model.design)).components,
    ["sql", "chart"],
  );
  for (const components of [["chart", "chart"], ["code!"], null])
    assert.throws(() => createAgentDesign("sidebar", { components }));
  assert.throws(() =>
    resolveDesignLayers("coding", {
      user: JSON.parse('{"__proto__":{"a":true}}'),
    }),
  );
});
test("reject stale updates without overwriting the local edit", async () => {
  const client = createDesignClient(
    "/prefs",
    async (_, init) =>
      new Response(null, { status: init.method === "PUT" ? 412 : 304 }),
  );
  assert.equal(await client.load("agent", 1), undefined);
  await assert.rejects(
    client.save("agent", 1, { components: [] }),
    DesignRevisionConflict,
  );
});
