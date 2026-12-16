import test from "node:test";
import assert from "node:assert/strict";
import {
  validFields,
  validAnswers,
  compareLines,
  applySelection,
} from "@shiluyuan/agent-ui-kit/core";
import {
  createFormSurface,
  basicCatalog,
} from "@shiluyuan/agent-ui-kit/adapters/a2ui";
const fields = [
  { kind: "text", prompt: "Label" },
  { kind: "single", prompt: "Color", options: ["Red", "Blue"] },
  { kind: "multiple", prompt: "Tags", options: ["1", "2"] },
];
test("required decisions reject duplicates, missing and forged values", () => {
  assert(validFields(fields));
  assert(!validFields([...fields, fields[0]]));
  assert(!validFields([{ ...fields[0], url: "https://example.org" }]));
  assert(!validFields([{ ...fields[2], options: ["a", "a"] }]));
  assert(validAnswers(fields, ["ok", "Red", ["1", "2"]]));
  for (const a of [
    ["", "Blue", ["1"]],
    ["ok", "Yellow", ["1"]],
    ["ok", "Red", ["1", "1"]],
    ["ok", "Blue", []],
    ["ok", "Blue", ["2"], {}],
  ])
    assert(!validAnswers(fields, a));
});
test("A2UI partial component batches are atomic, isolated and deletable", () => {
  const run = createFormSurface("job");
  const send = (op, body) =>
    run({ version: "1.0", [op]: { surfaceId: "job", ...body } });
  const create = () => send("createSurface", { catalogId: basicCatalog });
  const update = (...components) => send("updateComponents", { components });
  const set = (path, value) => send("updateDataModel", { path, value });
  assert.throws(() =>
    send("createSurface", { catalogId: basicCatalog, sendDataModel: true }),
  );
  assert.throws(() => send("createSurface", { catalogId: "wrong" }));
  create();
  assert.throws(() => create());
  const root = {
    id: "root",
    component: "Column",
    children: ["title", "color"],
  };
  const title = {
    id: "title",
    component: "TextField",
    label: "Label",
    value: { "@path": "/title" },
  };
  const choice = {
    id: "color",
    component: "ChoicePicker",
    label: "Color",
    options: [
      { label: "Red", value: "R" },
      { label: "Blue", value: "B" },
    ],
    value: { "@path": "/color" },
  };
  assert.equal(update(root, title), undefined);
  assert.throws(() =>
    update(
      { ...title, label: "Changed" },
      { id: "x", component: "Button", action: {} },
    ),
  );
  assert.throws(() => update({ ...choice, value: { "@path": "/title" } }));
  assert.throws(() => set("/__proto__", "x"));
  assert.throws(() => send("deleteSurface", { surfaceId: "other" }));
  const view = update(choice);
  assert.equal(view.revision, 3);
  assert.deepEqual(view.fields, fields.slice(0, 2));
  view.fields[0].prompt = "untrusted mutation";
  assert.throws(() => set("/color", ["B", "R"]));
  assert.deepEqual(
    send("updateDataModel", { value: { title: "example", color: ["R"] } })
      .answers,
    ["example", "Red"],
  );
  assert.throws(() =>
    send("updateDataModel", {
      value: { title: "partial", color: ["missing"] },
    }),
  );
  assert.deepEqual(set("/color", ["B"]).answers, ["example", "Blue"]);
  set("/title", "hello");
  const bound = set("/color", ["B"]);
  assert.deepEqual(bound.answers, ["hello", "Blue"]);
  assert.equal(bound.fields[0].prompt, "Label");
  assert.deepEqual(
    update({ ...choice, variant: "multipleSelection" }).answers,
    ["hello", []],
  );
  assert.deepEqual(set("/color", ["B", "R"]).answers, [
    "hello",
    ["Blue", "Red"],
  ]);
  send("deleteSurface", {});
  assert.throws(() => update(root));
  create();
  assert.equal(update(root), undefined);
});
test("hunks round-trip, preserve line endings and reject ambiguous indexes", () => {
  const base = "😀\r\nmid\r\nend",
    draft = "new\r\nmid\r\nlast\n";
  const changes = compareLines(base, draft);
  assert.deepEqual(
    changes.map((c) => c.line),
    [1, 3],
  );
  assert.equal(applySelection(base, changes, [1]), "😀\r\nmid\r\nlast\n");
  for (const bad of [[], [1, 1], [2], [-1], [0.2]])
    assert.throws(() => applySelection(base, changes, bad));
  assert.throws(() => applySelection("other", changes, [0]));
  const pool = [
    "",
    "a",
    "\n",
    "a\n",
    "a\na\n",
    "a\r\nb\r\n",
    "Ω\n新",
    "\n".repeat(900),
  ];
  for (const a of pool)
    for (const b of pool) {
      const diff = compareLines(a, b);
      if (a === b) assert.deepEqual(diff, []);
      else
        assert.equal(
          applySelection(
            a,
            diff,
            diff.map((_, i) => i),
          ),
          b,
        );
    }
});
