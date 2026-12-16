import type { DecisionProps, PlanProps, ReviewProps } from "./decisions.js";

// Native elements provide keyboard behavior, form validation and inert text in both hosts.
export type Render<T> = (
  tag: string,
  props: Record<string, unknown>,
  ...children: (T | string)[]
) => T;
export function decisionView<T>(
  h: Render<T>,
  id: string,
  props: DecisionProps,
) {
  const { fields, answers, disabled, onChange } = props;
  return h(
    "div",
    { "data-auk": "decisions" },
    ...fields.map((f, i) => {
      const update = (v: string | string[]) =>
        onChange(
          fields.map((other, k) =>
            i === k ? v : (answers[k] ?? (other.kind === "multiple" ? [] : "")),
          ),
        );
      const name = id + "-" + i;
      const value = answers[i];
      const selected = Array.isArray(value) ? value : [];
      return h(
        "fieldset",
        { key: name, disabled },
        h("legend", {}, f.prompt),
        ...(f.kind === "text"
          ? [
              h("textarea", {
                "aria-label": f.prompt,
                rows: 2,
                required: true,
                maxLength: 1000,
                value: typeof value === "string" ? value : "",
                onInput: (e: Event) =>
                  update((e.target as HTMLTextAreaElement).value),
              }),
            ]
          : f.options.map((option) =>
              h(
                "label",
                { key: option },
                h("input", {
                  name,
                  type: f.kind === "single" ? "radio" : "checkbox",
                  value: option,
                  checked:
                    f.kind === "single"
                      ? value === option
                      : selected.includes(option),
                  onChange: (e: Event) =>
                    update(
                      f.kind === "single"
                        ? option
                        : (e.target as HTMLInputElement).checked
                          ? [...selected, option]
                          : selected.filter((o) => o !== option),
                    ),
                }),
                option,
              ),
            )),
      );
    }),
  );
}

export function planView<T>(
  h: Render<T>,
  { items, disabled, onChange }: PlanProps,
) {
  const titles = items.map((s) => s.title);
  return h(
    "ol",
    { "data-auk": "plan" },
    ...items.map(({ owner, title, status }, i) =>
      h(
        "li",
        { key: i },
        h("strong", {}, owner),
        h("small", {}, status),
        h("input", {
          type: "text",
          disabled,
          value: title,
          maxLength: 120,
          "aria-label": owner + " 的分工",
          onInput: (e: Event) => {
            const next = titles.slice();
            next[i] = (e.target as HTMLInputElement).value;
            onChange(next);
          },
        }),
        ...(items.length < 2
          ? []
          : [
              h(
                "select",
                {
                  "aria-label": owner + " 交换分工",
                  value: "",
                  disabled,
                  onChange: (e: Event) => {
                    const el = e.target as HTMLSelectElement;
                    if (!el.value) return;
                    const j = Number(el.value);
                    el.value = "";
                    const next = titles.slice();
                    [next[i], next[j]] = [next[j], next[i]];
                    onChange(next);
                  },
                },
                h("option", { value: "", disabled: true }, "交换分工"),
                ...items.flatMap((s, k) =>
                  k === i
                    ? []
                    : [h("option", { key: k, value: String(k) }, s.owner)],
                ),
              ),
            ]),
      ),
    ),
  );
}

export function reviewView<T>(
  h: Render<T>,
  { changes, selected, disabled, onChange }: ReviewProps,
) {
  return h(
    "div",
    { "data-auk": "review" },
    ...changes.map((change, i) =>
      h(
        "section",
        { key: i },
        h(
          "label",
          {},
          h("input", {
            type: "checkbox",
            disabled,
            checked: selected.includes(i),
            onChange: (e: Event) =>
              onChange(
                (e.target as HTMLInputElement).checked
                  ? [...selected, i].sort((a, b) => a - b)
                  : selected.filter((k) => k !== i),
              ),
          }),
          "采用修改 " + (i + 1) + " · 原文第 " + change.line + " 行",
        ),
        ...(change.before
          ? [h("pre", { "data-side": "before" }, "− " + change.before)]
          : []),
        ...(change.after
          ? [h("pre", { "data-side": "after" }, "+ " + change.after)]
          : []),
      ),
    ),
  );
}
