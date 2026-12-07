import type { ModelCardDefinition } from "./model-cards.js";
import type { Entry } from "./types.js";
import type { Actions } from "./actions.js";

const namespace = "agent-ui.artifacts";
const kind = "version-comparison.v1";
const maxChanges = 12;
const maxText = 512;
type Selection = { from?: number; to?: number; changes: string[] };
export type ComparisonEntry = Extract<Entry, { kind: "extension" }>;
export interface ComparisonProps {
  entry: ComparisonEntry;
  sessionId: string;
  openArtifact?: Actions["openArtifact"];
  compact?: boolean;
  versionLabel?: (version: number) => string;
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function version(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function readable(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= maxText;
}
function selection(
  input: Record<string, unknown>,
  ready: boolean,
): Selection | undefined {
  const { from, to, changes } = input;
  if ((ready || from !== undefined) && !version(from)) return;
  if ((ready || to !== undefined) && !version(to)) return;
  if (version(from) && version(to) && from >= to) return;
  if (ready && (!Array.isArray(changes) || !changes.length)) return;
  if (
    changes !== undefined &&
    (!Array.isArray(changes) ||
      changes.length > maxChanges ||
      !changes.every(readable))
  )
    return;
  return {
    ...(version(from) && { from }),
    ...(version(to) && { to }),
    changes: [...(changes ?? [])],
  };
}

/** Build from versions of ONE artifact already authorized by the host. */
export function artifactComparisonCard(artifact: {
  artifactId: string;
  title: string;
  versions: readonly number[];
}): ModelCardDefinition {
  const { artifactId, title } = artifact;
  const versions = [...new Set(artifact.versions)].sort((a, b) => a - b);
  if (
    !readable(artifactId) ||
    !readable(title) ||
    versions.length < 2 ||
    !versions.every(version)
  )
    throw new Error("Expected a visible artifact with at least two versions");
  const allowed = new Set(versions);
  return {
    name: "compare_artifact_versions",
    description:
      "Compare two available versions of this artifact. Select an earlier from and a later to. Describe only changes supported by the supplied version contents.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["from", "to", "changes"],
      properties: {
        from: { type: "integer", enum: versions },
        to: { type: "integer", enum: versions },
        changes: {
          type: "array",
          minItems: 1,
          maxItems: maxChanges,
          items: { type: "string", minLength: 1, maxLength: maxText },
        },
      },
    },
    project(input, snapshot) {
      if (
        !object(input) ||
        Object.keys(input).some((k) => !["from", "to", "changes"].includes(k))
      )
        throw new Error("Invalid comparison fields");
      const fields = selection(input, snapshot.phase === "ready");
      if (
        !fields ||
        [fields.from, fields.to].some((v) => v !== undefined && !allowed.has(v))
      )
        throw new Error("Invalid comparison selection");
      const pair =
        fields.from && fields.to
          ? " · v" + fields.from + " → v" + fields.to
          : "";
      return {
        type: "extension.published",
        runId: snapshot.runId,
        data: {
          namespace,
          kind,
          entityId: snapshot.entityId,
          revision: snapshot.revision,
          payload: { artifactId, title, phase: snapshot.phase, ...fields },
          fallback: [title + pair, ...fields.changes].join("\n"),
        },
      };
    },
  };
}

export function readArtifactComparison(entry: Entry) {
  if (
    entry.kind !== "extension" ||
    entry.value.namespace !== namespace ||
    entry.value.kind !== kind
  )
    return;
  const p = entry.value.payload;
  if (
    !readable(p.artifactId) ||
    !readable(p.title) ||
    (p.phase !== "ready" && p.phase !== "draft")
  )
    return;
  const fields = selection(p, p.phase === "ready");
  if (fields)
    return {
      ...fields,
      artifactId: p.artifactId,
      title: p.title,
      ready: p.phase === "ready",
    };
}
