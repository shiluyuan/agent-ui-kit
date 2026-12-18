import { createProductProfile, uiEventProfiles } from "./product-profile.js";
import { typographyRanges, resolveTypography } from "./typography.js";
import type { EventType } from "./types.js";

export const designRanges = {
  ...typographyRanges,
  processSize: [11, 16, 0.1],
  processLeading: [1.3, 2, 0.05],
  processIndent: [12, 40, 1],
  processHeight: [24, 44, 1],
  timeSize: [10, 15, 0.1],
  titleSize: [14, 22, 1],
  tableSize: [11, 16, 1],
  tableLeading: [16, 28, 1],
  cellPadding: [2, 12, 1],
} as const;
export const designSwitches = [
  "expandWhileRunning",
  "collapseOnComplete",
  "collapseSummaries",
  "respectManualToggle",
  "showDuration",
  "showToolCount",
  "showFailures",
  "showPreviews",
  "showDetails",
  "showCommentary",
  "showEvidence",
  "openEvidence",
] as const;
export type DesignMetrics = Record<keyof typeof designRanges, number>;
export type DesignSwitches = Record<(typeof designSwitches)[number], boolean>;
const colors = [
  "textColor",
  "mutedColor",
  "accentColor",
  "backgroundColor",
  "surfaceColor",
  "borderColor",
  "dangerColor",
] as const;
export type DesignColors = Record<(typeof colors)[number], string>;
export const workspaceComponents = [
  "chart",
  "table",
  "sql",
  "references",
  "filters",
  "files",
  "review",
] as const;
export type WorkspaceComponent = (typeof workspaceComponents)[number];
export interface AgentDesign {
  components?: readonly WorkspaceComponent[];
  version: 1;
  events: readonly EventType[];
  layout: "workbench" | "chat";
  variant: "compact" | "standard";
  metrics: DesignMetrics;
  behavior: DesignSwitches;
  colors: DesignColors;
}
export type DesignOverrides = Partial<
  Pick<AgentDesign, "components" | "events" | "layout" | "variant">
> & {
  metrics?: Partial<DesignMetrics>;
  behavior?: Partial<DesignSwitches>;
  colors?: Partial<DesignColors>;
};
export type DesignPreset = "workbench" | "assistant" | "sidebar" | "coding";
function baseDesign(name: DesignPreset): AgentDesign {
  const dense = name === "workbench",
    side = name === "sidebar",
    code = name === "coding";
  if (!dense && !side && !code && name !== "assistant")
    throw TypeError("Unknown design preset");
  return {
    version: 1,
    layout: dense || code ? "workbench" : "chat",
    variant: dense || side ? "compact" : "standard",
    events: [
      ...uiEventProfiles[
        side
          ? "chat"
          : code
            ? "all"
            : name === "assistant"
              ? "assistant"
              : "workbench"
      ],
    ],
    metrics: {
      ...resolveTypography(
        dense
          ? {
              preset: "data",
              fontSizeBody: 14,
              lineHeight: 1.55,
              paragraphGap: 6,
              fontSizeCode: 13,
            }
          : side
            ? "sidebar"
            : code
              ? "coding"
              : "chat",
      ),
      processSize: dense ? 12.2 : side ? 12 : 13,
      processLeading: 1.55,
      processIndent: 22,
      processHeight: dense || side ? 28 : 32,
      timeSize: dense ? 11 : 11.5,
      titleSize: 16,
      tableSize: 13,
      tableLeading: 19,
      cellPadding: 6,
    },
    behavior: {
      expandWhileRunning: true,
      collapseOnComplete: !code,
      collapseSummaries: true,
      respectManualToggle: true,
      showDuration: true,
      showToolCount: true,
      showFailures: true,
      showPreviews: !side,
      showDetails: !side,
      showCommentary: !side,
      showEvidence: dense,
      openEvidence: true,
    },
    colors: {
      textColor: "#111b30",
      mutedColor: "#425370",
      accentColor: "#205dc2",
      backgroundColor: "#ffffff",
      surfaceColor: "#f5f7fb",
      borderColor: "#dfe5ec",
      dangerColor: "#b12d39",
    },
  };
}
function record(
  value: unknown,
  allowed: readonly string[],
  required = false,
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    throw TypeError("Invalid design object");
  if (
    Object.keys(value).some((k) => !allowed.includes(k)) ||
    (required && allowed.some((k) => !Object.hasOwn(value, k)))
  )
    throw TypeError("Invalid design fields");
  return value as Record<string, unknown>;
}
function applyLayer(d: AgentDesign, source: unknown, full: boolean) {
  const layer = record(
    source,
    full
      ? [
          ...(source &&
          typeof source === "object" &&
          Object.hasOwn(source, "components")
            ? ["components"]
            : []),
          "version",
          "events",
          "layout",
          "variant",
          "metrics",
          "colors",
          "behavior",
        ]
      : [
          "components",
          "events",
          "layout",
          "variant",
          "metrics",
          "colors",
          "behavior",
        ],
    full,
  );
  if (full && layer.version !== 1)
    throw TypeError("Unsupported design version");
  if ("components" in layer) {
    const list = layer.components;
    if (
      !Array.isArray(list) ||
      new Set(list).size !== list.length ||
      list.some((k) => !workspaceComponents.includes(k))
    )
      throw TypeError("Invalid components");
    d.components = [...list];
  }
  if ("layout" in layer) {
    if (layer.layout !== "workbench" && layer.layout !== "chat")
      throw TypeError("Invalid layout");
    d.layout = layer.layout;
  }
  if ("variant" in layer) {
    if (layer.variant !== "standard" && layer.variant !== "compact")
      throw TypeError("Invalid variant");
    d.variant = layer.variant;
  }
  if ("events" in layer) {
    const e = layer.events;
    if (
      !Array.isArray(e) ||
      e.length > uiEventProfiles.all.length ||
      new Set(e).size !== e.length
    )
      throw TypeError("Invalid event selection");
    d.events = createProductProfile({ events: e }).events;
  }
  if ("metrics" in layer) {
    const fields = record(layer.metrics, Object.keys(designRanges), full);
    for (const [key, v] of Object.entries(fields)) {
      const k = key as keyof DesignMetrics,
        [lo, hi, step] = designRanges[k];
      if (
        typeof v !== "number" ||
        !Number.isFinite(v) ||
        v < lo ||
        v > hi ||
        Math.abs(Math.round((v - lo) / step) - (v - lo) / step) > 1e-6
      )
        throw RangeError("Invalid design metric " + k);
      d.metrics[k] = v;
    }
  }
  if ("colors" in layer) {
    const fields = record(layer.colors, colors, full);
    for (const [key, v] of Object.entries(fields)) {
      if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v))
        throw TypeError("Invalid color " + key);
      d.colors[key as keyof DesignColors] = v;
    }
  }
  if ("behavior" in layer) {
    const fields = record(layer.behavior, designSwitches, full);
    for (const [key, v] of Object.entries(fields)) {
      if (typeof v !== "boolean") throw TypeError("Invalid switch " + key);
      d.behavior[key as keyof DesignSwitches] = v;
    }
  }
  return d;
}
/** Ordered layers, e.g. product → bot → session → reader. Never pass authorization policy here. */
export function createAgentDesign(
  base: DesignPreset | AgentDesign = "workbench",
  ...layers: DesignOverrides[]
): AgentDesign {
  const design =
    typeof base === "string"
      ? baseDesign(base)
      : applyLayer(baseDesign("workbench"), base, true);
  for (const overrides of layers) applyLayer(design, overrides, false);
  return design;
}
export function importAgentDesign(json: string) {
  if (typeof json !== "string" || json.length > 32768)
    throw TypeError("Invalid design size");
  return applyLayer(baseDesign("workbench"), JSON.parse(json), true);
}
export function exportAgentDesign(design: AgentDesign) {
  return JSON.stringify(
    applyLayer(baseDesign("workbench"), design, true),
    null,
    2,
  );
}
/** Separate data, actions and disclosure state from the portable settings. */
export function resolveAgentDesign(input: AgentDesign) {
  const { layout, variant, events, metrics, behavior, colors, components } =
    createAgentDesign(input);
  const {
    showPreviews,
    showDetails,
    showCommentary,
    showEvidence,
    openEvidence,
    ...flags
  } = behavior;
  const {
    processSize,
    processLeading,
    processIndent,
    processHeight,
    timeSize,
    titleSize,
    tableSize,
    tableLeading,
    cellPadding,
    ...type
  } = metrics;
  const profile = createProductProfile({
    events,
    layout,
    typography: { preset: layout === "workbench" ? "data" : "chat", ...type },
    display: {
      processGroups: "adaptive",
      commentary: showCommentary ? "shown" : "hidden",
    },
    tokens: {
      ...colors,
      processSize,
      processLeading,
      processIndent,
      processHeight,
      timeSize,
      titleSize,
      tableSize,
      tableLeading,
      cellPadding,
    },
  });
  return {
    ...profile,
    components: components ?? workspaceComponents,
    process: { ...flags, variant, showPreviews, showDetails },
    evidence: {
      enabled: showEvidence && events.includes("tool.completed"),
      initiallyOpen: openEvidence,
    },
  };
}
