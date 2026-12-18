import {
  validFields,
  validAnswers,
  type DecisionField,
  type Answers,
} from "../core/decisions.js";
export const basicCatalog =
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
type Obj = Record<string, unknown>;
function assert(ok: unknown): asserts ok {
  if (!ok) throw new TypeError("Unsupported A2UI form");
}
function object(v: unknown, keys: string[]): Obj {
  assert(
    v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      Object.keys(v).every((k) => keys.includes(k)),
  );
  return v as Obj;
}
function name(s: unknown): string {
  assert(
    typeof s === "string" &&
      /^[a-zA-Z][\w-]{0,63}$/.test(s) &&
      !Object.hasOwn(Object.prototype, s),
  );
  return s;
}
function parseField(raw: unknown) {
  const o = object(raw, [
    "id",
    "component",
    "label",
    "value",
    "variant",
    "options",
  ]);
  const id = name(o.id);
  assert(id !== "root" && object(o.value, ["@path"])["@path"] === "/" + id);
  const prompt = o.label;
  assert(typeof prompt === "string");
  if (o.component === "TextField") {
    assert(!("variant" in o) && !("options" in o));
    return {
      id,
      field: { kind: "text" as const, prompt },
      values: [] as string[],
    };
  }
  assert(
    o.component === "ChoicePicker" &&
      Array.isArray(o.options) &&
      o.options.length <= 8,
  );
  assert(
    o.variant === undefined ||
      o.variant === "mutuallyExclusive" ||
      o.variant === "multipleSelection",
  );
  const values: string[] = [];
  const options = o.options.map((option) => {
    const { label, value } = object(option, ["label", "value"]);
    assert(
      typeof value === "string" &&
        value.length > 0 &&
        value.length <= 80 &&
        !values.includes(value) &&
        typeof label === "string",
    );
    values.push(value);
    return label;
  });
  const field: DecisionField = {
    kind: o.variant === "multipleSelection" ? "multiple" : "single",
    prompt,
    options,
  };
  return { id, field, values };
}

/** One reducer per authorized surface, fed ordered JSON messages. It never invokes actions. */
export function createFormSurface(surfaceId: string) {
  name(surfaceId);
  let active = false,
    revision = 0;
  let nodes = new Map<string, ReturnType<typeof parseField>>(),
    children: string[] = [];
  let data = new Map<string, string | string[]>();
  return (input: unknown) => {
    const envelope = object(input, [
      "version",
      "createSurface",
      "updateComponents",
      "updateDataModel",
      "deleteSurface",
    ]);
    assert(envelope.version === "1.0" && Object.keys(envelope).length === 2);
    const op = Object.keys(envelope).find((k) => k !== "version")!;
    const next = new Map(nodes),
      model = new Map(data);
    let order = children;
    if (op === "createSurface") {
      const c = object(envelope[op], [
        "surfaceId",
        "catalogId",
        "sendDataModel",
      ]);
      assert(
        !active &&
          c.surfaceId === surfaceId &&
          c.catalogId === basicCatalog &&
          (c.sendDataModel === undefined || c.sendDataModel === false),
      );
      active = true;
      revision++;
      return;
    }
    assert(active);
    if (op === "deleteSurface") {
      assert(object(envelope[op], ["surfaceId"]).surfaceId === surfaceId);
      nodes.clear();
      data.clear();
      children = [];
      active = false;
      revision++;
      return;
    }
    if (op === "updateComponents") {
      const { surfaceId: id, components } = object(envelope[op], [
        "surfaceId",
        "components",
      ]);
      assert(
        id === surfaceId &&
          Array.isArray(components) &&
          components.length > 0 &&
          components.length <= 7,
      );
      const seen = new Set<string>();
      for (const c of components) {
        const key = name(c?.id);
        assert(!seen.has(key));
        seen.add(key);
        if (key === "root") {
          const root = object(c, ["id", "component", "children"]);
          assert(
            root.component === "Column" &&
              Array.isArray(root.children) &&
              root.children.length > 0 &&
              root.children.length <= 6,
          );
          order = root.children.map(name);
          assert(
            !order.includes("root") && new Set(order).size === order.length,
          );
        } else {
          const item = parseField(c);
          assert(validFields([item.field]));
          if (next.has(key)) model.delete(key);
          next.set(key, item);
        }
      }
      assert(next.size <= 6);
    } else {
      const {
        surfaceId: id,
        path,
        value,
      } = object(envelope[op], ["surfaceId", "path", "value"]);
      assert(id === surfaceId);
      function bind(key: string, value: unknown) {
        const node = next.get(key);
        assert(node);
        if (node.field.kind === "text") {
          assert(typeof value === "string" && value.length <= 1000);
          model.set(key, value);
        } else {
          assert(
            Array.isArray(value) &&
              value.length <= (node.field.kind === "single" ? 1 : 8) &&
              new Set(value).size === value.length &&
              value.every((v) => node.values.includes(v)),
          );
          model.set(key, [...value]);
        }
      }
      if (path === undefined || path === "") {
        const values = object(value, [...next.keys()]);
        model.clear();
        for (const [key, item] of Object.entries(values)) bind(name(key), item);
      } else {
        assert(typeof path === "string" && path.startsWith("/"));
        bind(name(path.slice(1)), value);
      }
    }
    const ready = order.length > 0 && order.every((k) => next.has(k));
    const fields = ready ? order.map((k) => next.get(k)!.field) : [];
    if (ready) assert(validFields(fields));
    nodes = next;
    data = model;
    children = order;
    revision++;
    if (!ready) return;
    const answers: Answers = order.map((key, i) => {
      const value = data.get(key),
        f = fields[i];
      if (f.kind === "text") return typeof value === "string" ? value : "";
      const labels = Array.isArray(value)
        ? value.map((v) => f.options[nodes.get(key)!.values.indexOf(v)])
        : [];
      return f.kind === "single" ? (labels[0] ?? "") : labels;
    });
    const view = {
      surfaceId,
      revision,
      fields: structuredClone(fields),
      answers,
    };
    const issuedRevision = revision;
    formSubmissions.set(view, (reply) => {
      assert(
        active && issuedRevision === revision && validAnswers(fields, reply),
      );
      return Object.fromEntries(
        order.map((key, i) => {
          const node = nodes.get(key)!,
            field = node.field,
            answer = reply[i];
          return [
            key,
            field.kind === "text"
              ? answer
              : [answer]
                  .flat()
                  .map((s) => node.values[field.options.indexOf(s)]),
          ];
        }),
      );
    });
    return view;
  };
}

const formSubmissions = new WeakMap<
  object,
  (answers: Answers) => Record<string, unknown>
>();
/** Only the current form can submit. Display labels never replace option identifiers. */
export function encodeFormAnswers(view: object, answers: Answers) {
  const encode = formSubmissions.get(view);
  assert(encode);
  return encode(answers);
}
