import type { Appearance } from "./appearance.js";
import type { EventType } from "./types.js";
import type { Display, Detail, PresentationPreset } from "./presentation.js";
import type { ThemeTokens } from "./theme.js";
import type { TypographyInput } from "./typography.js";
import { createProductProfile, type EventSelection } from "./product-profile.js";

export type ProductForm =
  | "chat"
  | "sidebar"
  | "floating"
  | "copilot"
  | "workspace"
  | "bot"
  | "fleet"
  | "coding"
  | "data-agent"
  | "document-agent"
  | "review"
  | "mobile-chat";
export type PresentationFamily =
  | "reasoning"
  | "tool"
  | "activity"
  | "terminal"
  | "diff"
  | "approval"
  | "interaction"
  | "delegation"
  | "artifact";
export type PresentationPlacement = "conversation" | "inspector" | "card" | "hidden";
export type PresentationValue = "hidden" | "summary" | "expanded" | "inspector";

export interface PresentationRule {
  readonly visible: boolean;
  readonly whileStreaming: PresentationValue;
  readonly afterCompleted: PresentationValue;
  readonly onError: PresentationValue;
  readonly onWaiting: PresentationValue;
  readonly defaultExpanded: boolean;
  readonly allowManualToggle: boolean;
  readonly rememberUserChoice: boolean;
  readonly placement: PresentationPlacement;
  readonly density: "compact" | "comfortable";
}

export type PresentationPolicy = Readonly<Record<PresentationFamily, PresentationRule>>;

export interface AgentUIProfile {
  readonly version: 1;
  readonly id: string;
  readonly product: ProductForm;
  readonly shell: {
    readonly layout: Appearance["layout"];
    readonly sidebar: "none" | "sessions" | "run-tree" | "agent-presence";
    readonly inspector: "none" | "task-details" | "run-details" | "coding";
  };
  readonly events: {
    readonly selection: EventSelection;
    readonly resolved: readonly EventType[];
    readonly visible?: readonly EventType[];
    readonly hidden?: readonly EventType[];
  };
  readonly components: Readonly<Record<string, boolean>>;
  readonly catalogs: readonly string[];
  readonly capabilities: Readonly<Record<string, boolean>>;
  readonly presentation: PresentationPolicy;
  readonly ui: {
    readonly appearance: Partial<Appearance>;
    readonly display: Partial<Display>;
    readonly preset: PresentationPreset;
    readonly tokens: ThemeTokens;
    readonly density: "compact" | "comfortable";
    readonly typography?: TypographyInput;
  };
}

export interface AgentUIProfileLayer {
  readonly id?: string;
  readonly product?: ProductForm;
  readonly shell?: Partial<AgentUIProfile["shell"]>;
  readonly events?: {
    readonly selection?: EventSelection;
    readonly visible?: readonly EventType[];
    readonly hidden?: readonly EventType[];
  };
  readonly components?: Readonly<Record<string, boolean>>;
  readonly catalogs?: readonly string[];
  readonly capabilities?: Readonly<Record<string, boolean>>;
  readonly presentation?: Partial<Record<PresentationFamily, Partial<PresentationRule>>>;
  readonly ui?: {
    readonly appearance?: Partial<Appearance>;
    readonly display?: Partial<Display>;
    readonly preset?: PresentationPreset;
    readonly tokens?: ThemeTokens;
    readonly density?: "compact" | "comfortable";
    readonly typography?: TypographyInput;
  };
}

const families: readonly PresentationFamily[] = [
  "reasoning", "tool", "activity", "terminal", "diff", "approval", "interaction", "delegation", "artifact",
];
const rule = (value: Partial<PresentationRule> = {}): PresentationRule => ({
  visible: true,
  whileStreaming: "expanded",
  afterCompleted: "summary",
  onError: "expanded",
  onWaiting: "expanded",
  defaultExpanded: false,
  allowManualToggle: true,
  rememberUserChoice: true,
  placement: "conversation",
  density: "comfortable",
  ...value,
});

function defaultPresentation(product: ProductForm): PresentationPolicy {
  const inspector = product === "coding" || product === "workspace" || product === "fleet";
  return Object.freeze({
    reasoning: rule({ afterCompleted: "hidden", defaultExpanded: true }),
    tool: rule({ whileStreaming: "expanded", afterCompleted: "summary" }),
    activity: rule({ whileStreaming: "expanded", afterCompleted: "summary" }),
    terminal: rule({ placement: inspector ? "inspector" : "conversation", afterCompleted: "summary" }),
    diff: rule({ placement: inspector ? "inspector" : "conversation", afterCompleted: "summary" }),
    approval: rule({ onWaiting: "expanded", defaultExpanded: true }),
    interaction: rule({ onWaiting: "expanded", defaultExpanded: true }),
    delegation: rule({ whileStreaming: "summary", afterCompleted: "summary", placement: product === "fleet" ? "inspector" : "conversation" }),
    artifact: rule({ whileStreaming: "summary", afterCompleted: "summary", placement: "card" }),
  });
}

const defaultComponents = {
  chat: true,
  tools: true,
  reasoning: true,
  approvals: true,
  interactions: true,
  activities: true,
  tasks: true,
  delegation: true,
  runTree: false,
  agentPresence: false,
  codingSurface: false,
  artifactPreview: true,
  dataWorkspace: false,
  surfaces: true,
} as const;

function productDefaults(product: ProductForm): AgentUIProfileLayer {
  const workbench = ["workspace", "fleet", "coding", "data-agent", "review"].includes(product);
  return {
    product,
    shell: {
      layout: workbench ? "workspace" : product === "sidebar" || product === "copilot" ? "sidebar" : "single",
      sidebar: product === "fleet" ? "run-tree" : product === "workspace" || product === "bot" ? "sessions" : "none",
      inspector: product === "coding" ? "coding" : workbench ? "task-details" : "none",
    },
    events: { selection: workbench ? "workbench" : "assistant" },
    components: {
      ...defaultComponents,
      runTree: product === "fleet" || product === "workspace",
      agentPresence: product === "fleet" || product === "bot",
      codingSurface: product === "coding",
      dataWorkspace: product === "data-agent",
    },
    catalogs: ["basic"],
    capabilities: {
      allowQueue: product === "bot" || product === "fleet",
      allowInsert: product === "bot" || product === "fleet",
      allowSteer: product === "coding" || product === "fleet",
      allowApproval: true,
      allowResume: true,
    },
    ui: {
      preset: workbench ? "professional" : "standard",
      density: workbench ? "compact" : "comfortable",
      appearance: {
        layout: workbench ? "workspace" : product === "sidebar" || product === "copilot" ? "sidebar" : "single",
        messages: workbench ? "document" : "bubble",
        composer: workbench ? "bottom" : "inline",
        surface: workbench ? "glass" : "flat",
      },
      display: {
        tools: workbench ? "summary" : "detailed",
        reasoning: workbench ? "collapsed" : "expanded",
        activities: workbench ? "summary" : "detailed",
        subagents: product === "fleet" ? "detailed" : "summary",
        artifacts: "card",
      },
      typography: workbench ? "data" : "chat",
    },
  };
}

function mergeRule(base: PresentationRule, value?: Partial<PresentationRule>): PresentationRule {
  return { ...base, ...value };
}

/** Merge product → agent → conversation → user layers without changing authorization. */
export function resolveAgentUIProfile(
  product: ProductForm | AgentUIProfileLayer = "chat",
  ...layers: readonly AgentUIProfileLayer[]
): AgentUIProfile {
  const first = typeof product === "string" ? productDefaults(product) : product;
  const all = [typeof product === "string" ? first : product, ...layers];
  let productName: ProductForm = "chat";
  let id = "chat";
  let shell: AgentUIProfile["shell"] = { layout: "single", sidebar: "none", inspector: "none" };
  let events: AgentUIProfile["events"] = { selection: "assistant", resolved: [] };
  let components: Record<string, boolean> = { ...defaultComponents };
  let catalogs = ["basic"];
  let capabilities: Record<string, boolean> = {};
  let presentation: Record<PresentationFamily, PresentationRule> = Object.fromEntries(
    families.map((family) => [family, rule()]),
  ) as Record<PresentationFamily, PresentationRule>;
  let ui: AgentUIProfile["ui"] = {
    appearance: {}, display: {}, preset: "standard", tokens: {}, density: "comfortable", typography: "chat",
  };
  for (const layer of all) {
    if (layer.id) id = layer.id;
    if (layer.product) {
      productName = layer.product;
      presentation = { ...defaultPresentation(productName) };
    }
    if (layer.shell) shell = { ...shell, ...layer.shell } as AgentUIProfile["shell"];
    if (layer.events) events = { ...events, ...layer.events };
    if (layer.components) components = { ...components, ...layer.components };
    if (layer.catalogs) catalogs = [...layer.catalogs];
    if (layer.capabilities) capabilities = { ...capabilities, ...layer.capabilities };
    if (layer.presentation)
      for (const family of families)
        if (layer.presentation[family]) presentation[family] = mergeRule(presentation[family], layer.presentation[family]);
    if (layer.ui) {
      ui = {
        ...ui,
        ...layer.ui,
        appearance: { ...ui.appearance, ...layer.ui.appearance },
        display: { ...ui.display, ...layer.ui.display },
        tokens: { ...ui.tokens, ...layer.ui.tokens },
      };
    }
  }
  if (!id.trim()) throw new TypeError("Profile id is required");
  const selected = events.selection;
  const eventProfile = createProductProfile({
    events: selected,
    include: events.visible,
    exclude: events.hidden,
    preset: ui.preset,
    display: ui.display,
    tokens: ui.tokens,
  });
  return Object.freeze({
    version: 1,
    id,
    product: productName,
    shell: Object.freeze(shell),
    events: Object.freeze({ ...events, selection: selected, resolved: Object.freeze([...eventProfile.events]) }),
    components: Object.freeze({ ...components }),
    catalogs: Object.freeze([...catalogs]),
    capabilities: Object.freeze({ ...capabilities }),
    presentation: Object.freeze(presentation),
    ui: Object.freeze({
      ...ui,
      display: Object.freeze({ ...eventProfile.ui.display }),
      tokens: Object.freeze({ ...eventProfile.ui.tokens }),
    }),
  } as AgentUIProfile);
}

export const officialAgentUIProfiles = Object.freeze(
  Object.fromEntries(
    (["chat", "sidebar", "floating", "copilot", "workspace", "bot", "fleet", "coding", "data-agent", "document-agent", "review", "mobile-chat"] as const)
      .map((name) => [name, resolveAgentUIProfile(name, { id: name })]),
  ) as Record<ProductForm, AgentUIProfile>,
);

export function profileShowsEvent(profile: AgentUIProfile, type: EventType) {
  const visible = profile.events.visible;
  if (profile.events.hidden?.includes(type)) return false;
  return profile.events.resolved.includes(type) && (!visible || visible.includes(type));
}

export interface PresentationContext {
  readonly family: PresentationFamily;
  readonly status: "streaming" | "completed" | "error" | "waiting" | "idle";
  readonly manual?: "expanded" | "collapsed";
  readonly product?: Partial<PresentationRule>;
  readonly agent?: Partial<PresentationRule>;
  readonly conversation?: Partial<PresentationRule>;
  readonly user?: Partial<PresentationRule>;
}

export interface PresentationState {
  readonly visible: boolean;
  readonly value: PresentationValue;
  readonly expanded: boolean;
  readonly placement: PresentationPlacement;
  readonly source: "manual" | "user" | "conversation" | "agent" | "product" | "event";
}

/** Resolve display state with manual choices taking precedence over profile defaults. */
export function resolvePresentationState(profile: AgentUIProfile, context: PresentationContext): PresentationState {
  const base = profile.presentation[context.family];
  const layers = [
    ["product", context.product],
    ["agent", context.agent],
    ["conversation", context.conversation],
    ["user", context.user],
  ] as const;
  const merged = layers.reduce((value, [, layer]) => ({ ...value, ...layer }), base);
  if (context.manual) {
    return {
      visible: merged.visible,
      value: context.manual === "expanded" ? "expanded" : "summary",
      expanded: context.manual === "expanded",
      placement: merged.placement,
      source: "manual",
    };
  }
  const source = context.user ? "user" : context.conversation ? "conversation" : context.agent ? "agent" : context.product ? "product" : "event";
  const value = context.status === "streaming"
    ? merged.whileStreaming
    : context.status === "completed"
      ? merged.afterCompleted
      : context.status === "error"
        ? merged.onError
        : context.status === "waiting"
          ? merged.onWaiting
          : merged.defaultExpanded ? "expanded" : "summary";
  return {
    visible: merged.visible && value !== "hidden",
    value,
    expanded: value === "expanded",
    placement: value === "inspector" ? "inspector" : merged.placement,
    source,
  };
}
