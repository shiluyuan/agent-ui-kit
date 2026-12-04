import type { PromptValues } from "./extension-selection.js";
export type ExtensionKind = "tool" | "mcp" | "skill" | "prompt";
export interface ExtensionItem {
  id: string;
  kind: ExtensionKind;
  description: string;
  enabled: boolean;
  available: boolean;
  reason?: string;
  route?: string;
  parameters?: readonly string[];
  tools: readonly string[];
  requiredTools: readonly string[];
}
export interface ExtensionCatalog {
  revision: number;
  botDefaults?: readonly string[];
  items: readonly ExtensionItem[];
}
export interface ExtensionListProps {
  catalog: ExtensionCatalog;
  selected?: readonly string[];
  busy?: boolean;
  labels?: Partial<
    Record<
      | "botDefault"
      | "removeMissingDefault"
      | "enabled"
      | "selected"
      | "edit"
      | "remove"
      | "addTool"
      | "addMcp"
      | "addSkill"
      | "addPrompt",
      string
    >
  >;
  formatReason?: (item: ExtensionItem) => string;
  onSetEnabled?: (id: string, enabled: boolean, revision: number) => void;
  onSetBotDefaults?: (ids: string[], revision: number) => void;
  onSelect?: (id: string, selected: boolean) => void;
  onRegister?: (kind: Exclude<ExtensionKind, "prompt">) => void;
  onRegisterPrompt?: () => void;
  promptValues?: PromptValues;
  onPromptChange?: (id: string, parameter: string, value: string) => void;
  onEdit?: (item: ExtensionItem, revision: number) => void;
  onRemove?: (id: string, revision: number) => void;
}
const labels = {
  enabled: "Enabled",
  botDefault: "Use by default for this Bot",
  removeMissingDefault: "Remove missing Bot default",
  selected: "Use in this run",
  edit: "Edit",
  remove: "Remove",
  addTool: "Register tool",
  addMcp: "Register MCP server",
  addSkill: "Register skill",
  addPrompt: "Register prompt template",
};
/** Frameworks share action semantics. The authoritative revision belongs to the host. */
export function extensionControls(p: ExtensionListProps) {
  const l = { ...labels, ...p.labels };
  const { revision } = p.catalog;
  const defaults = p.catalog.botDefaults ?? [];
  const editDefaults = p.catalog.botDefaults && p.onSetBotDefaults
    ? (id: string, use: boolean) => {
        const ids = defaults.filter((key) => key !== id);
        p.onSetBotDefaults?.(use ? [...ids, id] : ids, revision);
      }
    : undefined;
  const missing = defaults
    .filter((id) => !p.catalog.items.some(item => item.id === id))
    .map((id) => ({
      id,
      label: l.removeMissingDefault,
      remove: editDefaults ? () => editDefaults(id, false) : undefined,
    }));
  const register = p.onRegister
    ? (["tool", "mcp", "skill"] as const).map((kind, i) => ({
        label: [l.addTool, l.addMcp, l.addSkill][i],
        run: () => p.onRegister?.(kind),
      }))
    : [];
  if (p.onRegisterPrompt)
    register.push({ label: l.addPrompt, run: p.onRegisterPrompt });
  const items = p.catalog.items.map((item) => {
    const selected = p.selected?.includes(item.id) ?? false;
    const switches = [
      ...(p.onSetEnabled
        ? [
            {
              label: l.enabled,
              checked: item.enabled,
              disabled: !!p.busy,
              change: (value: boolean) =>
                p.onSetEnabled?.(item.id, value, revision),
            },
          ]
        : []),
      ...(editDefaults
        ? [{
            label: l.botDefault,
            checked: defaults.includes(item.id),
            disabled: !!p.busy || (!item.available && !defaults.includes(item.id)),
            change: (use: boolean) => editDefaults(item.id, use),
          }]
        : []),
      ...(p.onSelect
        ? [
            {
              label: l.selected,
              checked: selected,
              disabled: !!p.busy || (!item.available && !selected),
              change: (value: boolean) => p.onSelect?.(item.id, value),
            },
          ]
        : []),
    ];
    const actions = [
      ...(p.onEdit
        ? [{ label: l.edit, run: () => p.onEdit?.(item, revision) }]
        : []),
      ...(p.onRemove
        ? [{ label: l.remove, run: () => p.onRemove?.(item.id, revision) }]
        : []),
    ];
    const fields =
      selected && item.kind === "prompt" && p.onPromptChange
        ? (item.parameters ?? []).map((name) => {
            const values =
              p.promptValues && Object.hasOwn(p.promptValues, item.id)
                ? p.promptValues[item.id]
                : undefined;
            return {
              name,
              value: values && Object.hasOwn(values, name) ? values[name] : "",
              disabled: !!p.busy || !item.available,
              change: (value: string) =>
                p.onPromptChange?.(item.id, name, value),
            };
          })
        : [];
    return {
      fields,
      item,
      reason: item.reason ? (p.formatReason?.(item) ?? item.reason) : undefined,
      switches,
      actions,
    };
  });
  return { items, register, missing };
}
