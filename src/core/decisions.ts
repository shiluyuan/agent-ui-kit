// Fields are positional within an immutable, host-issued question. No model-supplied
// property names are used as keys or as HTML attributes.
export type DecisionField =
  | { kind: "text"; prompt: string }
  | { kind: "single" | "multiple"; prompt: string; options: string[] };
export type Answers = (string | string[])[];
export interface DecisionProps {
  fields: DecisionField[];
  answers: Answers;
  disabled?: boolean;
  onChange: (answers: Answers) => void;
}

function clean(s: unknown, limit: number): s is string {
  return (
    typeof s === "string" &&
    s.length <= limit &&
    !!s.trim() &&
    !/[\x00\ud800-\udfff]/u.test(s)
  );
}

export function validFields(value: unknown): value is DecisionField[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 6 &&
    Array.from(value).every((f) => {
      if (!f || !clean(f.prompt, 160)) return false;
      if (f.kind === "text") return Object.keys(f).length === 2;
      return (
        (f.kind === "single" || f.kind === "multiple") &&
        Object.keys(f).length === 3 &&
        Array.isArray(f.options) &&
        f.options.length >= 2 &&
        f.options.length <= 8 &&
        Array.from(f.options).every((o) => clean(o, 80) && o === o.trim()) &&
        new Set(f.options).size === f.options.length
      );
    }) &&
    new Set(value.map((f) => f.prompt.trim())).size === value.length
  );
}

export function validAnswers(
  fields: DecisionField[],
  value: unknown,
): value is Answers {
  return (
    validFields(fields) &&
    Array.isArray(value) &&
    value.length === fields.length &&
    fields.every((f, i) => {
      const answer = value[i];
      if (f.kind === "text") return clean(answer, 1000);
      if (f.kind === "single")
        return typeof answer === "string" && f.options.includes(answer);
      return (
        Array.isArray(answer) &&
        answer.length > 0 &&
        answer.length <= f.options.length &&
        new Set(answer).size === answer.length &&
        Array.from(answer).every((o) => f.options.includes(o))
      );
    }) &&
    JSON.stringify(value).length <= 4000
  );
}

export interface PlanItem {
  owner: string;
  title: string;
  status: string;
}
export interface PlanProps {
  items: PlanItem[];
  disabled?: boolean;
  onChange: (titles: string[]) => void;
}

export interface TextChange {
  line: number;
  before: string;
  after: string;
  start: number;
}
export interface ReviewProps {
  changes: TextChange[];
  selected: number[];
  disabled?: boolean;
  onChange: (selection: number[]) => void;
}

// Keep terminators attached to their lines. Offsets are UTF-16 indices, so
// rebuilding the candidate never normalizes CRLF, emoji or final newlines.
export function compareLines(base: string, draft: string): TextChange[] {
  if (base === draft) return [];
  const whole = [{ line: 1, start: 0, before: base, after: draft }];
  if (base.length + draft.length > 200000) return whole;
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = lines(base),
    b = lines(draft);
  const stride = b.length + 1,
    cells = (a.length + 1) * stride;
  if (cells > 500000) return whole;
  const common = new Uint32Array(cells);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const k = i * stride + j;
      common[k] =
        a[i] === b[j]
          ? 1 + common[k + stride + 1]
          : Math.max(common[k + 1], common[k + stride]);
    }
  }
  let i = 0,
    j = 0,
    start = 0;
  const changes: TextChange[] = [];
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      start += a[i++].length;
      j++;
      continue;
    }
    const left = i,
      right = j;
    while (a[i] !== b[j]) {
      const k = i * stride + j;
      if (
        j === b.length ||
        (i < a.length && common[k + stride] >= common[k + 1])
      )
        i++;
      else j++;
    }
    const before = a.slice(left, i).join("");
    changes.push({
      line: left + 1,
      start,
      before,
      after: b.slice(right, j).join(""),
    });
    if (changes.length > 64) return whole;
    start += before.length;
  }
  return changes;
}

/** Pass only changes recomputed by the host from the pinned version and draft. */
export function applySelection(
  base: string,
  changes: TextChange[],
  selected: number[],
) {
  const keep = new Set(selected);
  if (
    !keep.size ||
    keep.size !== selected.length ||
    selected.some((i) => !Number.isInteger(i) || i < 0 || i >= changes.length)
  )
    throw new RangeError("Invalid change selection");
  let offset = 0,
    result = "";
  changes.forEach(({ start, before, after }, i) => {
    if (start < offset || !base.startsWith(before, start))
      throw new RangeError("Wrong base");
    result += base.slice(offset, start) + (keep.has(i) ? after : before);
    offset = start + before.length;
  });
  return result + base.slice(offset);
}
