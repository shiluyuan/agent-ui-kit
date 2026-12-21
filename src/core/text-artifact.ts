/** One plain text document per history. Version numbers are contiguous from 1. */
export interface TextRevision {
  readonly version: number;
  readonly text: string;
  readonly restoredFrom?: number;
}
export type TextChangeRequest = { baseVersion: number } & (
  { text: string; restore?: never } | { restore: number; text?: never }
);
export type RevisionResult = {
  status: "conflict" | "saved" | "unchanged";
  history: readonly TextRevision[];
};
export const artifactTextLimit = 32000;

function valid(text: string) {
  return (
    typeof text === "string" &&
    text.length <= artifactTextLimit &&
    !!text.trim() &&
    !text.includes("\0") &&
    !text.includes("\r")
  );
}
export function checkTextHistory(history: readonly TextRevision[]) {
  if (
    !Array.isArray(history) ||
    !history.length ||
    Array.from(history).some(
      (v, i) =>
        !v ||
        v.version !== i + 1 ||
        !valid(v.text) ||
        (v.restoredFrom !== undefined &&
          (!Number.isSafeInteger(v.restoredFrom) ||
            v.restoredFrom < 1 ||
            v.restoredFrom > i ||
            history[v.restoredFrom - 1]?.text !== v.text)),
    )
  )
    throw TypeError("Invalid document history");
  return history;
}

/** Pure transition. The host must authenticate, compare and persist atomically. */
export function reviseTextArtifact(
  history: readonly TextRevision[],
  change: TextChangeRequest,
): RevisionResult {
  const last = checkTextHistory(history).at(-1)!;
  if (
    !change ||
    !Number.isSafeInteger(change.baseVersion) ||
    change.baseVersion < 1 ||
    "restore" in change === "text" in change
  )
    throw TypeError("Invalid document change");
  if (last.version !== change.baseVersion)
    return { status: "conflict", history };
  const restore = change.restore;
  if (
    "restore" in change &&
    (restore === undefined ||
      !Number.isSafeInteger(restore) ||
      restore < 1 ||
      restore > last.version)
  )
    throw RangeError("Unknown document version");
  const text = restore === undefined ? change.text : history[restore - 1].text;
  if (text === undefined || !valid(text))
    throw TypeError("Invalid document text");
  if (text === last.text) return { status: "unchanged", history };
  const next = {
    version: last.version + 1,
    text,
    ...(restore === undefined ? {} : { restoredFrom: restore }),
  };
  return { status: "saved", history: [...history, next] };
}
