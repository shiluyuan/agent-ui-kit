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
  type Actions,
  type Entry,
  type EventSourceAdapter,
  type LiveState,
  type ConversationState,
  type Display,
  type PresentationPreset,
  type TimelineOptions,
  selectTimeline,
} from "../core/index.js";
import { themeVariables, type ThemeTokens } from "../core/theme.js";
import type { Appearance } from "../core/appearance.js";
export type { Appearance } from "../core/appearance.js";
export type { ThemeTokens } from "../core/theme.js";
import { requestCardKey } from "../core/actions.js";
import { useEntryAction } from "./entry-action.js";
import {
  provideCardSettings,
  useCardSettings,
  type CardLabels,
} from "./card-settings.js";
export type { CardDisplay, CardLabels } from "./card-settings.js";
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

type ApprovalEntry = Extract<Entry, { kind: "approval" }>;
export const ApprovalCard: DefineComponent<{
  sessionId: string;
  entry: ApprovalEntry;
  resolveApproval?: Actions["resolveApproval"];
}> = defineComponent({
  name: "AgentApprovalCard",
  props: {
    sessionId: { type: String, required: true },
    entry: { type: Object as PropType<ApprovalEntry>, required: true },
    resolveApproval: Function as PropType<Actions["resolveApproval"]>,
  },
  setup(props, { slots }) {
    const { state, perform } = useEntryAction(() =>
      requestCardKey(props.sessionId, props.entry),
    );
    return () => {
      const { entry, resolveApproval } = props;
      const busy = ["submitting", "accepted"].includes(state.value.status);
      return h(
        "section",
        {
          class: "auk-card",
          "data-kind": "approval",
          "data-status": entry.status,
          "aria-label": entry.request.title,
        },
        [
          h("strong", entry.request.title),
          entry.status === "pending" && resolveApproval
            ? h(
                "div",
                { class: "auk-actions" },
                entry.request.options.map((option) =>
                  h(
                    "button",
                    {
                      key: option.id,
                      type: "button",
                      disabled: busy,
                      onClick: () =>
                        perform(option.id, (id) =>
                          resolveApproval({
                            sessionId: props.sessionId,
                            runId: entry.runId,
                            requestId: entry.id,
                            optionId: option.id,
                            clientRequestId: id,
                            continuation: entry.request.continuation,
                          }),
                        ),
                    },
                    option.label,
                  ),
                ),
              )
            : h(
                "span",
                { role: "status" },
                slots.status?.({ entry }) ??
                  entry.request.options.find((o) => o.id === entry.optionId)
                    ?.label ??
                  entry.status,
              ),
          state.value.status === "error" && entry.status === "pending"
            ? h("span", { role: "alert" }, state.value.error)
            : null,
        ],
      );
    };
  },
});

export const AgentUI: DefineComponent<{
  appearance?: Partial<Appearance>;
  theme?: "light" | "dark" | "auto";
  density?: "compact" | "comfortable";
  tokens?: ThemeTokens;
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
    tokens: Object as PropType<ThemeTokens>,
    preset: String as PropType<PresentationPreset>,
    display: Object as PropType<Partial<Display>>,
    labels: Object as PropType<Partial<CardLabels>>,
  },
  setup(props, { slots }) {
    const parent = provideCardSettings(props);
    return () =>
      h(
        "div",
        {
          class: "auk",
          "data-root": parent.value.nested ? undefined : "",
          "data-theme":
            props.theme ?? (parent.value.nested ? undefined : "auto"),
          "data-density":
            props.density ?? (parent.value.nested ? undefined : "compact"),
          style: themeVariables(props.tokens),
        },
        slots.default?.(),
      );
  },
});
export * from "./extensions.js";
export * from "./shell.js";
export * from "./message.js";
export { usePagedTimeline, vTimelineAnchor } from "./paging.js";
export * from "./artifact-comparison.js";
export { UsageCard } from "./usage.js";
