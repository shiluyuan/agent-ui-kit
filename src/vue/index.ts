import {
  defineComponent,
  h,
  computed,
  onMounted,
  onUnmounted,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type DefineComponent,
  type ShallowRef,
  type PropType,
} from "vue";
import {
  createConversation,
  watchConversation,
  type EventSourceAdapter,
  type LiveState,
  type ConversationState,
  type Display,
  type PresentationPreset,
  type TimelineOptions,
  selectTimeline,
  type AgentUIProfile,
} from "../core/index.js";
import {
  typographyVariables,
  type TypographyInput,
} from "../core/typography.js";
import { themeVariables, type ThemeTokens } from "../core/theme.js";
import type { Appearance } from "../core/appearance.js";
export type { Appearance } from "../core/appearance.js";
export type { ThemeTokens } from "../core/theme.js";
import {
  provideCardSettings,
  useCardSettings,
  type CardLabels,
} from "./card-settings.js";
export type { CardDisplay, CardLabels } from "./card-settings.js";
export { ApprovalCard } from "./approval-card.js";
export { InteractionCard } from "./interaction-card.js";
export { ReasoningCard, ToolCallCard, ArtifactCard } from "./cards.js";

export type {
  Display,
  PresentationPreset,
  TimelineRow,
} from "../core/presentation.js";
export function useTimeline(
  state: MaybeRefOrGetter<ConversationState>,
  options: MaybeRefOrGetter<TimelineOptions> = {},
) {
  const settings = useCardSettings();
  return computed(() =>
    selectTimeline(toValue(state), toValue(options), settings.value.display),
  );
}

export function useConversation(options: {
  sessionId: MaybeRefOrGetter<string>;
  source: MaybeRefOrGetter<EventSourceAdapter>;
}): ShallowRef<LiveState> {
  const session = () => toValue(options.sessionId);
  const source = () => toValue(options.source);
  const live = shallowRef<LiveState>({
    state: createConversation(session()),
    connection: "connecting",
  });
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = watch(
      [session, source],
      ([id, adapter], _prior, cleanup) => {
        cleanup(
          watchConversation(id, adapter, (value) => {
            live.value = value;
          }),
        );
      },
      { immediate: true, flush: "sync" },
    );
  });
  onUnmounted(() => stop?.());
  return live;
}

export const AgentUI: DefineComponent<{
  appearance?: Partial<Appearance>;
  theme?: "light" | "dark" | "auto";
  density?: "compact" | "comfortable";
  typography?: TypographyInput;
  tokens?: ThemeTokens;
  profile?: AgentUIProfile;
  preset?: PresentationPreset;
  display?: Partial<Display>;
  labels?: Partial<CardLabels>;
}> = defineComponent({
  name: "AgentUI",
  props: {
    appearance: Object as PropType<Partial<Appearance>>,
    theme: {
      type: String as PropType<"light" | "dark" | "auto">,
    },
    density: {
      type: String as PropType<"compact" | "comfortable">,
    },
    typography: [String, Object] as PropType<TypographyInput>,
    tokens: Object as PropType<ThemeTokens>,
    profile: Object as PropType<AgentUIProfile>,
    preset: String as PropType<PresentationPreset>,
    display: Object as PropType<Partial<Display>>,
    labels: Object as PropType<Partial<CardLabels>>,
  },
  setup(props, { slots }) {
    const parent = provideCardSettings(props);
    const profileUi = computed(() => props.profile?.ui);
    return () => {
      const resolvedTypography = props.typography ?? profileUi.value?.typography;
      return h(
        "div",
        {
          class: "auk",
          "data-root": parent.value.nested ? undefined : "",
          "data-theme":
            props.theme ?? (parent.value.nested ? undefined : "auto"),
          "data-density":
            props.density ?? profileUi.value?.density ?? (parent.value.nested ? undefined : "compact"),
          "data-typography":
            typeof resolvedTypography === "string"
              ? resolvedTypography
              : resolvedTypography?.preset,
          style: resolvedTypography
            ? typographyVariables(resolvedTypography, { ...profileUi.value?.tokens, ...props.tokens })
            : themeVariables({ ...profileUi.value?.tokens, ...props.tokens }),
        },
        slots.default?.(),
      );
    };
  },
});
export * from "./extensions.js";
export * from "./shell.js";
export * from "./message.js";
export * from "./conversation.js";
export { usePagedTimeline, vTimelineAnchor } from "./paging.js";
export * from "./artifact-comparison.js";
export { UsageCard } from "./usage.js";
export * from "./controls.js";
export * from "./tool-cards.js";
export * from "./activity.js";
export * from "./activity-stream.js";
export * from "./agent-presence.js";
export * from "./followup-queue.js";
export * from "./prompt-injection.js";
export * from "./account-inbox.js";
export * from "./agent-panel.js";
export * from "./work-details.js";
export * from "./decisions.js";
export { processVisibility } from "../core/presentation.js";
export * from "./capabilities.js";
export * from "./single-agent.js";
export * from "./typography.js";

export * from "./process.js";
export * from "./data-workspace.js";
export * from "./draft-indicator.js";
export * from "./session-workspace.js";
export * from "./coding-surface.js";
export * from "./surface.js";
export * from "./content-part.js";
