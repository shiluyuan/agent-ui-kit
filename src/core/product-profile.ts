import type { AgentEvent, Entry, EventType } from "./types.js";
import type { Display, PresentationPreset } from "./presentation.js";
import { resolveTypography, type TypographyInput } from "./typography.js";
import type { ThemeTokens } from "./theme.js";

const chat = [
  "run.started",
  "run.status",
  "message.delta",
  "message.completed",
  "approval.requested",
  "approval.resolved",
  "approval.expired",
  "interaction.requested",
  "interaction.answered",
  "interaction.expired",
] as const;
const assistant = [
  ...chat,
  "reasoning.delta",
  "reasoning.completed",
  "tool.input.delta",
  "tool.input.ready",
  "tool.started",
  "tool.progress",
  "tool.completed",
  "activity.snapshot",
  "activity.delta",
  "artifact.saved",
] as const;
const workbench = [
  ...assistant,
  "message.snapshot",
  "task.linked",
  "task.updated",
  "extension.published",
  "usage.observed",
  "delegation.observed",
  "input.receipt",
  "prompt.injection",
  "diff.updated",
  "terminal.output",
  "run.diagnostic",
] as const;
const all = [
  ...workbench,
  "run.options",
  "run.capabilities",
] as const satisfies readonly EventType[];
export const uiEventProfiles = Object.freeze({
  chat: Object.freeze(chat),
  assistant: Object.freeze(assistant),
  workbench: Object.freeze(workbench),
  all: Object.freeze(all),
});
export type EventSelection =
  keyof typeof uiEventProfiles | readonly EventType[];
export interface ProductProfileOptions {
  events?: EventSelection;
  include?: readonly EventType[];
  exclude?: readonly EventType[];
  layout?: "chat" | "workbench";
  preset?: PresentationPreset;
  display?: Partial<Display>;
  typography?: TypographyInput;
  tokens?: ThemeTokens;
}
function validate(names: readonly EventType[]) {
  if (!Array.isArray(names)) throw TypeError("Expected an event array");
  for (const name of names)
    if (!all.includes(name))
      throw TypeError("Unknown UI event: " + String(name));
  return names;
}
/** Apply to a tap AFTER durable reduction. An input lifecycle and an entry
 * family are distinct: for example, five tool event types update one row. */
export function createProductProfile(options: ProductProfileOptions = {}) {
  const { events = "assistant", include = [], exclude = [] } = options;
  const selected =
    typeof events === "string" && Object.hasOwn(uiEventProfiles, events)
      ? uiEventProfiles[events]
      : events;
  if (typeof selected === "string") throw TypeError("Unknown UI event profile");
  const set = new Set([...validate(selected), ...validate(include)]);
  for (const t of validate(exclude)) set.delete(t);
  const names = Object.freeze(all.filter((name) => set.has(name)));
  const entries = new Set<Entry["kind"]>();
  for (const type of names) {
    const family = type.split(".")[0];
    if (family !== "run") entries.add(family as Entry["kind"]);
  }
  const style =
    options.layout ?? (events === "workbench" ? "workbench" : "chat");
  const dense = style === "workbench";
  const typography: TypographyInput =
    options.typography ??
    (dense
      ? {
          preset: "data",
          fontSizeBody: 14,
          lineHeight: 1.55,
          paragraphGap: 6,
          fontSizeCode: 13,
        }
      : "chat");
  resolveTypography(typography);
  const requested = options.display?.entries;
  const display: Partial<Display> = {
    ...(dense ? { processGroups: "adaptive" as const } : {}),
    ...(events === "chat" ? { commentary: "hidden" as const } : {}),
    ...options.display,
    entries: [...entries].filter(
      (kind) => !requested || requested === "all" || requested.includes(kind),
    ),
  };
  const tokens: ThemeTokens = {
    ...(dense
      ? {
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif',
          fontFamilyMono:
            'ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace',
        }
      : {}),
    ...options.tokens,
  };
  return {
    events: names,
    accepts: (event: Pick<AgentEvent, "type">) => set.has(event.type),
    ui: {
      typography,
      tokens,
      display,
      preset: options.preset ?? "standard",
      "data-workbench": dense ? "" : undefined,
    },
  };
}
