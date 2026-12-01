import {
  defineComponent,
  h,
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
} from "../core/index.js";
import { themeVariables, type ThemeTokens } from "../core/theme.js";
export type { ThemeTokens } from "../core/theme.js";
import { createAction, initialAction } from "../core/actions.js";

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
    const state = shallowRef(initialAction);
    let perform: ReturnType<typeof createAction>;
    watch(
      () =>
        JSON.stringify([
          props.sessionId,
          props.entry.key,
          props.entry.createdAt,
        ]),
      (_id, _old, cleanup) => {
        let active = true;
        cleanup(() => {
          active = false;
        });
        state.value = initialAction;
        perform = createAction((s) => {
          if (active) state.value = s;
        });
      },
      { immediate: true, flush: "sync" },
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
  theme?: "light" | "dark" | "auto";
  density?: "compact" | "comfortable";
  tokens?: ThemeTokens;
}> = defineComponent({
  name: "AgentUI",
  props: {
    theme: {
      type: String as PropType<"light" | "dark" | "auto">,
      default: "auto",
    },
    density: {
      type: String as PropType<"compact" | "comfortable">,
      default: "compact",
    },
    tokens: Object as PropType<ThemeTokens>,
  },
  setup(props, { slots }) {
    return () =>
      h(
        "div",
        {
          class: "auk",
          "data-root": "",
          "data-theme": props.theme,
          "data-density": props.density,
          style: themeVariables(props.tokens),
        },
        slots.default?.(),
      );
  },
});
