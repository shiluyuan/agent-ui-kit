const tokenMap = {
  fontFamily: "font",
  fontFamilyMono: "mono",
  fontSizeBody: "text-body",
  fontSizeControl: "text-control",
  fontSizeCaption: "text-caption",
  fontSizeCode: "text-code",
  lineHeight: "leading",
  headingScale: "heading-scale",
  textColor: "fg",
  mutedColor: "muted",
  backgroundColor: "bg",
  surfaceColor: "surface",
  accentColor: "accent",
  onAccentColor: "on-accent",
  focusColor: "focus",
  borderColor: "border",
  inputBorderColor: "input-border",
  successColor: "success",
  warningColor: "warning",
  dangerColor: "danger",
  borderRadius: "radius",
  cardRadius: "card-radius",
  spaceUnit: "space",
  rowGap: "row-gap",
  processSize: "process-size",
  processHeight: "process-height",
  processIndent: "process-indent",
  processLeading: "process-leading",
  timeSize: "time-size",
  titleSize: "title-size",
  tableSize: "table-size",
  tableLeading: "table-leading",
  cellPadding: "cell-padding",
  paragraphGap: "paragraph-gap",
  cardPadding: "card-padding",
  controlHeight: "control-height",
  contentMaxWidth: "content-max-width",
  sidebarWidth: "sidebar-width",
  inspectorWidth: "inspector-width",
  shellMinHeight: "shell-min-height",
  glassBlur: "glass-blur",
  panelShadow: "panel-shadow",
  userBubbleColor: "user-bubble",
  assistantBubbleColor: "assistant-bubble",
} as const;
export type ThemeTokens = Partial<
  Record<keyof typeof tokenMap, string | number>
>;
export function themeVariables(tokens?: ThemeTokens) {
  const variables: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(tokens ?? {})) {
    if (!Object.hasOwn(tokenMap, name))
      throw new Error("Unknown Agent UI token: " + name);
    const unitless = name === "processLeading" || name === "lineHeight" || name === "headingScale";
    variables["--auk-" + tokenMap[name as keyof ThemeTokens]] =
      typeof value === "number" && !unitless ? String(value) + "px" : value;
  }
  return variables;
}
