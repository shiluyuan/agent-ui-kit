export type AgentPanelMode = "main" | "side";

export interface AgentPanelLabels {
  main: string;
  side: string;
  collapse: string;
  expand: string;
  resize: string;
}

/** Controlled presentation only. Callbacks request changes from the host. */
export interface AgentPanelOptions {
  mode: AgentPanelMode;
  onModeChange?: (mode: AgentPanelMode) => void;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Preferred side width in CSS pixels, capped by the available inline size. */
  sideWidth?: number;
  minSideWidth?: number;
  maxSideWidth?: number;
  onSideWidthChange?: (width: number) => void;
  title?: string;
  labels?: Partial<AgentPanelLabels>;
}

const defaults: AgentPanelLabels = {
  main: "Open as main conversation",
  side: "Move to side panel",
  collapse: "Collapse conversation",
  expand: "Expand conversation",
  resize: "Side panel width",
};

function pixels(value: number | undefined, fallback: number) {
  return value !== undefined && Number.isFinite(value) && value >= 1
    ? Math.round(value) : fallback;
}

export function agentPanelView(p: AgentPanelOptions) {
  const min = pixels(p.minSideWidth, 280);
  const max = Math.max(min, pixels(p.maxSideWidth, 800));
  const clamp = (px: number) => Math.min(max, Math.max(min, Math.round(px)));
  const width = clamp(pixels(p.sideWidth, 400));
  const mode = p.mode === "side" ? "side" : "main";
  const collapsed = Boolean(p.collapsed);
  const title = p.title?.trim() || "Assistant";
  const label = (id: keyof AgentPanelLabels) => p.labels?.[id]?.trim() || defaults[id];
  const controls = [];
  if (p.onModeChange && !collapsed) {
    const action = mode === "side" ? "main" : "side";
    controls.push({ key: "mode", action, label: label(action), request: () => p.onModeChange?.(action) });
  }
  if (p.onCollapsedChange) {
    const action = collapsed ? "expand" : "collapse";
    controls.push({ key: "collapse", action, label: label(action), request: () => p.onCollapsedChange?.(!collapsed) });
  }
  const resize = mode === "side" && !collapsed && min < max && p.onSideWidthChange
    ? {
        min, max, width, label: label("resize"),
        request(px: number) {
          const next = clamp(px);
          if (Number.isFinite(next) && next !== width) p.onSideWidthChange?.(next);
        },
      }
    : null;
  return {
    title, mode, collapsed, controls, resize, width,
    hidden: collapsed && !p.onCollapsedChange,
    showBar: Boolean(p.title?.trim() || controls.length),
  };
}
