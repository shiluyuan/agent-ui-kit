import {
  defineComponent,
  h,
  type DefineComponent,
  type PropType,
  type VNode,
} from "vue";
import {
  buildRunForest,
  pendingEntries,
  selectInbox,
  type Actions,
  type Capabilities,
  type ConversationState,
  type Display,
  type PresentationOptions,
  type PresentationPreset,
} from "../core/index.js";
import { useCardSettings } from "./card-settings.js";
import { ApprovalCard } from "./approval-card.js";
import { InteractionCard } from "./interaction-card.js";

export {
  Composer,
  type ComposerDraft,
  type ComposerProps,
} from "./composer.js";

const state = {
  type: Object as PropType<ConversationState>,
  required: true as const,
};

export type PendingListProps = PresentationOptions & {
  state: ConversationState;
  routedOnly?: boolean;
  actions?: Actions;
  capabilities?: Capabilities;
  receiptTimeoutMs?: number;
};

export const PendingList: DefineComponent<PendingListProps> = defineComponent({
  name: "AgentPendingList",
  props: {
    state,
    routedOnly: Boolean,
    actions: Object as PropType<Actions>,
    capabilities: Object as PropType<Capabilities>,
    receiptTimeoutMs: Number,
    preset: String as PropType<PresentationPreset>,
    display: Object as PropType<Partial<Display>>,
  },
  setup(props) {
    const settings = useCardSettings();
    return () => {
      const { state, routedOnly, actions, capabilities, receiptTimeoutMs } =
        props;
      const pending = routedOnly
        ? selectInbox(state, props, settings.value.display)
        : pendingEntries(state);
      const { sessionId } = state;
      return h(
        "div",
        { key: sessionId },
        pending.map((entry) => {
          const card = { key: entry.key, sessionId, receiptTimeoutMs };
          if (entry.kind === "approval")
            return h(ApprovalCard, {
              ...card,
              entry,
              resolveApproval: capabilities?.resolveApproval
                ? actions?.resolveApproval
                : undefined,
            });
          if (entry.kind === "interaction")
            return h(InteractionCard, {
              ...card,
              entry,
              answer: capabilities?.answer ? actions?.answer : undefined,
            });
          return null;
        }),
      );
    };
  },
});
export const Inbox = PendingList;

export const RunTree: DefineComponent<{ state: ConversationState }> =
  defineComponent({
    name: "AgentRunTree",
    props: { state },
    setup(props) {
      const settings = useCardSettings();
      return () => {
        const { labels } = settings.value;
        const roots = buildRunForest(props.state);
        function branch({ run, children }: (typeof roots)[number]): VNode {
          return h("li", { key: run.id }, [
            run.meta.label ?? run.meta.agentId ?? run.id,
            " ",
            h(
              "small",
              { "data-status": run.status },
              run.status === "ended"
                ? (labels.ended ?? "Ended · outcome unknown")
                : run.status,
            ),
            children.length ? h("ul", children.map(branch)) : null,
          ]);
        }
        return h("nav", { "aria-label": labels.agents ?? "Agent runs" }, [
          h("ul", roots.map(branch)),
        ]);
      };
    },
  });
