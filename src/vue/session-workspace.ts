import {
  createTurnDisplay,
  type TurnHistoryProps,
  type TurnHistoryOptions,
} from "../core/conversations/turn-display.js";
import { mountTurnResult, type ResultActions } from "../core/conversations/turn-result.js";
import type { ResultPreview } from "../core/conversations/window.js";
import type { AgentDesign } from "../core/agent-design.js";
export type { TurnHistoryProps, TurnHistoryOptions } from "../core/conversations/turn-display.js";
import {
  computed,
  onMounted,
  defineComponent,
  h,
  shallowRef,
  watch,
  type DefineComponent,
  type ShallowRef,
  type PropType,
  type VNode,
} from "vue";
import type { Render } from "../core/decision-views.js";
import type {
  ConversationWorkspace,
  ConversationWorkspaceProps,
  ConversationWorkspaceView,
} from "../core/conversations/workspace.js";
import {
  renderComposer,
  renderHistory,
  renderQuestions,
  renderSessions,
  renderShare,
} from "../core/conversations/render.js";

export type { ConversationWorkspaceProps } from "../core/conversations/workspace.js";
export function useConversationWorkspace(
  source: () => ConversationWorkspace,
): ShallowRef<Readonly<ConversationWorkspaceView>> {
  const state = shallowRef(source().getSnapshot());
  watch(
    source,
    (workspace, _, cleanup) => {
      const update = () => {
        state.value = workspace.getSnapshot();
      };
      cleanup(workspace.subscribe(update));
      update();
    },
    { immediate: true, flush: "sync" },
  );
  return state;
}
const element: Render<VNode> = (tag, attrs, ...children) => {
  for (const key of ["onKeyDown", "onCompositionStart"]) {
    if (key in attrs) {
      attrs["on" + key[2] + key.slice(3).toLowerCase()] = attrs[key];
      delete attrs[key];
    }
  }
  return h(tag, attrs, children);
};
function component(
  name: string,
  render: (
    h: Render<VNode>,
    workspace: ConversationWorkspace,
    view: ConversationWorkspaceView,
  ) => VNode,
): DefineComponent<ConversationWorkspaceProps> {
  return defineComponent({
    name,
    props: { workspace: { type: Object as PropType<ConversationWorkspace>, required: true } },
    setup(props) {
      const view = useConversationWorkspace(() => props.workspace);
      return () => render(element, props.workspace, view.value);
    },
  });
}
export const SessionNavigator = component("SessionNavigator", renderSessions);
export const QuestionNavigator = component("QuestionNavigator", renderQuestions);
export const WorkspaceComposer = component("WorkspaceComposer", renderComposer);

const FilePreview = defineComponent({
  name: "FilePreview",
  props: {
    preview: { type: Object as PropType<ResultPreview>, required: true },
    design: { type: Object as PropType<AgentDesign>, required: true },
    actions: Object as PropType<ResultActions>,
  },
  setup(props) {
    const root = shallowRef<HTMLDivElement>();
    watch(
      [root, () => props.preview, () => props.actions],
      ([el, preview, actions], _, cleanup) => {
        if (!el) return;
        const pane = mountTurnResult(el, preview, actions);
        const stop = watch(() => props.design, pane.update, { immediate: true });
        cleanup(() => {
          stop();
          pane.dispose();
        });
      },
      { flush: "post" },
    );
    return () => h("div", { ref: root });
  },
});
export const TurnHistory: DefineComponent<TurnHistoryProps> = defineComponent({
  name: "TurnHistory",
  props: {
    workspace: { type: Object as PropType<ConversationWorkspace>, required: true },
    options: Object as PropType<TurnHistoryOptions>,
  },
  setup(props) {
    const view = useConversationWorkspace(() => props.workspace);
    const display = computed(() => createTurnDisplay(props.workspace, props.options));
    const live = shallowRef(display.value.getSnapshot());
    onMounted(() =>
      watch(
        display,
        (d, _, cleanup) => {
          const update = () => {
            live.value = d.getSnapshot();
          };
          const off = d.subscribe(update),
            disconnect = d.connect();
          update();
          cleanup(() => {
            off();
            disconnect();
          });
        },
        { immediate: true, flush: "sync" },
      ),
    );
    return () => {
      const design = live.value.design;
      return renderHistory(element, props.workspace, view.value, display.value, (preview) =>
        h(FilePreview, { preview, design, actions: props.options?.results }),
      );
    };
  },
});
export const AnswerSharePreview = component("AnswerSharePreview", renderShare);
