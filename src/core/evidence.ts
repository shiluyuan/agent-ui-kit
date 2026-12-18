import { identity } from "./entry-reducer.js";
import type { Render } from "./decision-views.js";
import type { ConversationState } from "./types.js";

/** Produced by a trusted query service, never parsed from model text. */
export interface SqlEvidence {
  sessionId: string;
  runId: string;
  callId: string;
  statementId: string;
  purpose: string;
  executedSql: string;
  supportsAnswer: boolean;
}
export interface EvidenceProps {
  state: ConversationState;
  runId: string;
  records: readonly SqlEvidence[];
  onResult?: (receipt: SqlEvidence) => void;
  onQuery?: (receipt: SqlEvidence) => void;
  initiallyOpen?: boolean;
}
export function selectCoreSql({ state, runId, records }: EvidenceProps) {
  if (state.runs.get(runId)?.status !== "succeeded") return [];
  const seen = new Set<string>();
  return records.filter((r) => {
    if (
      r.sessionId !== state.sessionId ||
      r.runId !== runId ||
      r.supportsAnswer !== true ||
      !r.statementId.trim() ||
      !r.purpose.trim() ||
      !r.executedSql.trim()
    )
      return false;
    const tool = state.entries.get(identity("tool", runId, r.callId));
    const k = JSON.stringify([r.callId, r.statementId]);
    if (tool?.kind !== "tool" || tool.status !== "succeeded" || seen.has(k))
      return false;
    seen.add(k);
    return true;
  });
}
const sql =
  /--.*$|'(?:''|[^'])*'|\b(?:SELECT|FROM|JOIN|ON|WHERE|WITH|AS|GROUP|BY|HAVING|AND|OR|NOT|ORDER|LIMIT|OFFSET|UNION|ALL|DISTINCT|NULL|LEFT|INNER|RIGHT|OUTER|COUNT|AVG|MAX|MIN|SUM|CASE|WHEN|THEN|ELSE|END|DESC|ASC)\b/gi;
function codeLine<T>(h: Render<T>, line: string) {
  const parts: (string | T)[] = [];
  let i = 0;
  for (const m of line.matchAll(sql)) {
    const token = m[0],
      start = m.index!;
    parts.push(
      line.slice(i, start),
      h(
        "span",
        {
          class: token.startsWith("--")
            ? "auk-comment"
            : token.startsWith("'")
              ? "auk-string"
              : "auk-keyword",
        },
        token,
      ),
    );
    i = start + token.length;
  }
  parts.push(line.slice(i));
  return h("span", { class: "auk-sql-line" }, ...parts);
}
export function sqlCodeView<T>(h: Render<T>, value: string) {
  const lines = value.split("\n");
  return h(
    "pre",
    { class: "auk-sql", tabIndex: 0 },
    h(
      "code",
      {},
      ...lines.map((l, i) =>
        codeLine(h, l + (i === lines.length - 1 ? "" : "\n")),
      ),
    ),
  );
}
export function evidenceView<T>(
  h: Render<T>,
  p: EvidenceProps,
  open: boolean,
  toggle: () => void,
) {
  const records = selectCoreSql(p);
  if (!records.length) return null;
  return h(
    "section",
    { class: "auk-evidence" },
    h(
      "button",
      {
        class: "auk-trace-trigger",
        "aria-expanded": open,
        type: "button",
        onClick: toggle,
      },
      h("span", { "aria-hidden": true }, open ? "⌄" : "›"),
      "核心 SQL（" + records.length + "）",
    ),
    ...(open
      ? records.map((r) =>
          h(
            "article",
            { key: JSON.stringify([r.callId, r.statementId]) },
            h("strong", {}, r.purpose),
            sqlCodeView(h, r.executedSql),
            ...(p.onResult
              ? [
                  h(
                    "button",
                    { type: "button", onClick: () => p.onResult?.(r) },
                    "查看结果",
                  ),
                ]
              : []),
            ...(p.onQuery
              ? [
                  h(
                    "button",
                    { type: "button", onClick: () => p.onQuery?.(r) },
                    "前往查询台",
                  ),
                ]
              : []),
          ),
        )
      : []),
  );
}
