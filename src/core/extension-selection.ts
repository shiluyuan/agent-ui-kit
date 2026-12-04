import type { ExtensionCatalog } from "./extensions.js";

export type PromptValues = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;
export type SelectionIssue =
  | {
      kind: "unknown" | "unavailable" | "duplicate" | "unexpected-values";
      id: string;
    }
  | {
      kind: "missing-parameter" | "unknown-parameter";
      id: string;
      parameter: string;
    }
  | { kind: "required-tool"; id: string; tool: string; providers: string[] }
  | { kind: "selection-limit" | "bot-defaults-not-loaded" };

export function inspectExtensionSelection(
  catalog: ExtensionCatalog,
  selected: readonly string[],
  options: {
    promptValues?: PromptValues;
    fixedTools?: readonly string[];
  } = {},
) {
  const issues: SelectionIssue[] = [];
  const items = new Map(catalog.items.map((item) => [item.id, item]));
  const ids = new Set(selected);
  if (ids.size > 64) issues.push({ kind: "selection-limit" });
  const supplied = new Set(options.fixedTools);
  const seen = new Set<string>();
  const values = options.promptValues ?? {};
  for (const id of selected) {
    if (seen.has(id)) {
      issues.push({ kind: "duplicate", id });
      continue;
    }
    seen.add(id);
    const item = items.get(id);
    if (!item) issues.push({ kind: "unknown", id });
    else if (!item.enabled || !item.available)
      issues.push({ kind: "unavailable", id });
    else for (const tool of item.tools) supplied.add(tool);
  }
  for (const id of Object.keys(values)) {
    if (!ids.has(id) || items.get(id)?.kind !== "prompt")
      issues.push({ kind: "unexpected-values", id });
  }
  for (const id of ids) {
    const item = items.get(id);
    if (!item) continue;
    for (const tool of item.requiredTools) {
      if (!supplied.has(tool))
        issues.push({
          kind: "required-tool",
          id,
          tool,
          providers: catalog.items
            .filter((p) => p.enabled && p.available && p.tools.includes(tool))
            .map((p) => p.id),
        });
    }
    if (item.kind === "prompt") {
      const names = new Set(item.parameters);
      const fields = Object.hasOwn(values, id) ? values[id] : {};
      for (const parameter of names) {
        if (!Object.hasOwn(fields, parameter) || !fields[parameter]?.trim())
          issues.push({ kind: "missing-parameter", id, parameter });
      }
      for (const parameter of Object.keys(fields)) {
        if (!names.has(parameter))
          issues.push({ kind: "unknown-parameter", id, parameter });
      }
    }
  }
  const request = issues.length
    ? undefined
    : {
        extensions: [...selected],
        extensionRevision: catalog.revision,
        ...(Object.keys(values).length
          ? {
              promptValues: Object.fromEntries(
                Object.entries(values).map(([id, fields]) => [
                  id,
                  { ...fields },
                ]),
              ),
            }
          : {}),
      };
  return { issues, request };
}

/** Inspect the same Bot snapshot that the host will use when starting the run. */
export function inspectBotExtensionSelection(
  catalog: ExtensionCatalog,
  override?: readonly string[],
  options: Parameters<typeof inspectExtensionSelection>[2] = {},
) {
  const selected = override ?? catalog.botDefaults ?? [];
  const { issues, request } = inspectExtensionSelection(catalog, selected, options);
  if (!catalog.botDefaults) issues.push({ kind: "bot-defaults-not-loaded" });
  if (!request || issues.length) return { selected, issues, request: undefined };
  if (override !== undefined) return { selected, issues, request };
  const inherited = {
    extensionRevision: request.extensionRevision,
    ...(request.promptValues ? { promptValues: request.promptValues } : {}),
  };
  return { selected, issues, request: inherited };
}
