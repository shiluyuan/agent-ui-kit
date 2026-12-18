import { themeVariables, type ThemeTokens } from "./theme.js";

// Only numeric, bounded fields can cross a storage or JSON boundary. Brand
// colors, arbitrary CSS, paths and host identity never enter an export.
export const typographyRanges = {
  fontSizeBody: [12, 18, 1],
  lineHeight: [1.35, 2, 0.05],
  paragraphGap: [2, 16, 1],
  rowGap: [4, 20, 1],
  fontSizeCode: [11, 18, 1],
  fontSizeCaption: [11, 16, 1],
  fontSizeControl: [12, 18, 1],
  headingScale: [1, 1.4, 0.05],
  cardPadding: [4, 20, 1],
} as const;
export type TypographyMetrics = Record<keyof typeof typographyRanges, number>;
function metrics(
  fontSizeBody: number,
  lineHeight: number,
  paragraphGap: number,
  rowGap: number,
  fontSizeCode: number,
  fontSizeCaption: number,
  fontSizeControl: number,
  headingScale: number,
  cardPadding: number,
): Readonly<TypographyMetrics> {
  return Object.freeze({
    fontSizeBody,
    lineHeight,
    paragraphGap,
    rowGap,
    fontSizeCode,
    fontSizeCaption,
    fontSizeControl,
    headingScale,
    cardPadding,
  });
}
export const typographyPresets = Object.freeze({
  chat: metrics(14, 1.55, 6, 8, 13, 12, 13, 1.1, 10),
  sidebar: metrics(13, 1.5, 5, 6, 12, 12, 13, 1.1, 8),
  coding: metrics(13, 1.45, 4, 6, 13, 12, 13, 1.1, 8),
  data: metrics(13, 1.5, 4, 6, 12, 12, 13, 1.05, 8),
  research: metrics(15, 1.75, 9, 12, 14, 13, 14, 1.15, 12),
  floating: metrics(13, 1.5, 4, 6, 12, 11, 12, 1.05, 7),
});
export type TypographyPreset = keyof typeof typographyPresets;
export type Typography = {
  preset: TypographyPreset;
} & Partial<TypographyMetrics>;
export type TypographyInput = TypographyPreset | Typography;

function validate(raw: unknown): Typography {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Invalid typography");
  const value = raw as Record<string, unknown>;
  if (
    !Object.hasOwn(value, "preset") ||
    typeof value.preset !== "string" ||
    !Object.hasOwn(typographyPresets, value.preset)
  )
    throw new Error("Unknown typography preset");
  const result: Typography = { preset: value.preset as TypographyPreset };
  for (const [k, v] of Object.entries(value)) {
    if (k === "preset") continue;
    if (
      !Object.hasOwn(typographyRanges, k) ||
      typeof v !== "number" ||
      !Number.isFinite(v)
    )
      throw new Error("Invalid typography field: " + k);
    const key = k as keyof TypographyMetrics;
    const [low, high, step] = typographyRanges[key];
    const n = (v - low) / step;
    if (v < low || v > high || Math.abs(n - Math.round(n)) > 0.00001)
      throw new RangeError("Invalid typography value: " + k);
    result[key] = v;
  }
  return result;
}
export function resolveTypography(value: TypographyInput): TypographyMetrics {
  const { preset, ...overrides } = validate(
    typeof value === "string" ? { preset: value } : value,
  );
  return { ...typographyPresets[preset], ...overrides };
}
export function typographyVariables(
  value: TypographyInput,
  tokens?: ThemeTokens,
) {
  return themeVariables({ ...resolveTypography(value), ...tokens });
}
export function exportTypography(value: TypographyInput) {
  return JSON.stringify(
    {
      version: 1,
      typography: validate(
        typeof value === "string" ? { preset: value } : value,
      ),
    },
    null,
    2,
  );
}
export function importTypography(json: string) {
  if (json.length > 4096 || new TextEncoder().encode(json).length > 4096)
    throw new RangeError("Oversized typography profile");
  const parsed = JSON.parse(json);
  if (!parsed || parsed.version !== 1 || Object.keys(parsed).length !== 2)
    throw new Error("Invalid typography document");
  return validate(parsed.typography);
}

export interface TypographyPreference {
  value: Typography;
  custom: boolean;
  temporary: boolean;
  set: (value: Typography | null) => void;
}
const prefix = "auk:typography:1:";
const volatile = new Map<string, Typography | null>();
// A transcript may contain hundreds of rows with the same author.
// Cache only while subscribed to changes from other tabs.
const cache = new Map<string, Typography | null>();
const capturePositions = new Set<() => void>();
const listeners = new Set<() => void>();
let generation = 0;
export const typographyRevision = () => generation;
function changed() {
  for (const capture of capturePositions) capture();
  cache.clear();
  generation++;
  for (const listener of listeners) listener();
}
function external(e: StorageEvent) {
  if (e.key !== null && !e.key.startsWith(prefix)) return;
  if (e.key === null) volatile.clear();
  else volatile.delete(e.key);
  changed();
}
export function subscribeTypography(listener: () => void) {
  if (typeof window === "undefined") return () => {};
  if (listeners.size === 0) window.addEventListener("storage", external);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("storage", external);
      cache.clear();
    }
  };
}
export function savedTypography(scope: string): Typography | null {
  const key = prefix + scope;
  if (volatile.has(key)) return volatile.get(key) ?? null;
  if (cache.has(key)) return cache.get(key) ?? null;
  let value: Typography | null = null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) value = Object.freeze(importTypography(raw));
  } catch {
    // Unavailable or corrupt storage should never block a conversation.
  }
  if (listeners.size && cache.size < 512) cache.set(key, value);
  return value;
}
export function typographyPreference(
  scope: string,
  fallback: TypographyInput,
): TypographyPreference {
  const key = prefix + scope;
  const custom = savedTypography(scope);
  return {
    value:
      custom ??
      (typeof fallback === "string" ? { preset: fallback } : fallback),
    custom: !!custom,
    temporary: volatile.has(key),
    set(value) {
      const safe = value === null ? null : validate(value);
      if (typeof window === "undefined") return;
      try {
        if (safe) window.localStorage.setItem(key, exportTypography(safe));
        else window.localStorage.removeItem(key);
        volatile.delete(key);
      } catch {
        volatile.set(key, safe);
      }
      changed();
    },
  };
}

/** Keep the first visible text block stable while typography reflows a
 * transcript. Capture before notifying renderers. Restore after the DOM
 * commit, accounting for any native scroll anchoring already applied. */
export function observeTypographyScroll(
  box: HTMLElement,
  options: { following?: () => boolean; blocks?: string } = {},
) {
  const win = box.ownerDocument.defaultView;
  if (!win?.requestAnimationFrame) return () => {};
  const blocks =
    options.blocks ??
    ".auk-message :is(p, li, pre, tr, h1, h2, h3, h4, h5, h6), .auk-message > header";
  let frame: number | undefined;
  function capture() {
    if (!win || frame !== undefined || !box.isConnected || !box.clientHeight)
      return;
    const pinned =
      options.following?.() ??
      box.scrollHeight - box.scrollTop - box.clientHeight <= 2;
    const viewport = box.getBoundingClientRect();
    let anchor: Element | undefined;
    let offset = 0;
    if (!pinned) {
      for (const block of box.querySelectorAll(blocks)) {
        const rect = block.getBoundingClientRect();
        if (!rect.height || rect.bottom <= viewport.top) continue;
        if (rect.top >= viewport.bottom) break;
        anchor = block;
        offset = rect.top - viewport.top;
        if (offset >= 0) break;
      }
      if (!anchor) return;
    }
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      if (!box.isConnected || !box.clientHeight) return;
      if (pinned) box.scrollTop = box.scrollHeight;
      else if (anchor && box.contains(anchor))
        box.scrollTop +=
          anchor.getBoundingClientRect().top -
          box.getBoundingClientRect().top -
          offset;
    });
  }
  capturePositions.add(capture);
  return () => {
    capturePositions.delete(capture);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
  };
}
