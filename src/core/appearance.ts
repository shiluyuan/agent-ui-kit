/** Visual composition shared by both bindings. Event filtering lives in Display. */
export interface Appearance {
  layout: "single" | "sidebar" | "workspace";
  messages: "default" | "bubble" | "document";
  composer: "inline" | "bottom" | "landing";
  surface: "flat" | "glass";
}

const defaults: Appearance = {
  layout: "single", messages: "default", composer: "inline", surface: "flat",
};

export const appearancePresets = {
  chat: { ...defaults, messages: "bubble", composer: "bottom" },
  search: { ...defaults, messages: "document", composer: "landing" },
  research: { layout: "sidebar", messages: "document", composer: "landing", surface: "flat" },
  workbench: { layout: "workspace", messages: "document", composer: "bottom", surface: "glass" },
  studio: { ...defaults, layout: "sidebar", messages: "document" },
} as const satisfies Record<string, Appearance>;

export function resolveAppearance(
  options?: Partial<Appearance>,
  parent: Appearance = defaults,
): Appearance {
  return {
    layout: options?.layout ?? parent.layout,
    messages: options?.messages ?? parent.messages,
    composer: options?.composer ?? parent.composer,
    surface: options?.surface ?? parent.surface,
  };
}
