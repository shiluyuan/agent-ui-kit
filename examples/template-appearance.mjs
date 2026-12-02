import { appearancePresets } from "@shiluyuan/agent-ui-kit/core";

const lobe = {
  appearance: appearancePresets.chat,
  theme: "light",
  tokens: {
    backgroundColor: "#f8f8f8", surfaceColor: "#fff", contentMaxWidth: "100%",
    userBubbleColor: "#fff", assistantBubbleColor: "#fff", cardRadius: 12,
    shellMinHeight: "100dvh", cardPadding: 24, rowGap: 16,
  },
};

export const templateAppearance = {
  morphic: {
    appearance: appearancePresets.search,
    theme: "light",
    tokens: {
      backgroundColor: "#fcfcfc", surfaceColor: "#f5f5f5", textColor: "#171717",
      contentMaxWidth: 768, shellMinHeight: "100dvh", cardPadding: 16,
      borderColor: "#ebebeb", cardRadius: 24, rowGap: 0,
    },
  },
  "lobe-bubble": lobe,
  "lobe-document": {
    ...lobe,
    appearance: { ...lobe.appearance, messages: "document" },
  },
  "solid-glass": {
    appearance: appearancePresets.workbench,
    theme: "dark",
    tokens: {
      backgroundColor: "#0d0d0d", surfaceColor: "#151515", borderColor: "#303030",
      textColor: "#eaeaea", mutedColor: "#aaa", sidebarWidth: 216, inspectorWidth: 268,
      contentMaxWidth: 600, shellMinHeight: "100dvh", cardRadius: 10,
    },
  },
  scira: {
    appearance: appearancePresets.search, theme: "light",
    tokens: { backgroundColor: "#fafafa", cardRadius: 16, contentMaxWidth: 680, shellMinHeight: "100dvh" },
  },
  "assistant-ui": {
    appearance: { ...appearancePresets.chat, messages: "document" }, theme: "light",
    tokens: { backgroundColor: "#fff", rowGap: 16, contentMaxWidth: 680, shellMinHeight: "100dvh" },
  },
  kokonut: {
    appearance: appearancePresets.chat, theme: "light",
    tokens: { backgroundColor: "#f8f8f8", surfaceColor: "#fff", contentMaxWidth: 540, cardRadius: 12 },
  },
  "voice-studio": {
    appearance: appearancePresets.studio, theme: "dark",
    tokens: { backgroundColor: "#171923", surfaceColor: "#242737", textColor: "#f1f2fa", contentMaxWidth: 720, shellMinHeight: "100dvh" },
  },
};
