import { defineComponent, h, shallowRef, watch, type DefineComponent, type PropType } from "vue";
import type { AccountInboxProps, AccountInboxStore } from "../core/account-inbox.js";
import { ApprovalCard } from "./approval-card.js";
import { InteractionCard } from "./interaction-card.js";

export type { AccountInboxProps } from "../core/account-inbox.js";
export const AccountInbox: DefineComponent<AccountInboxProps> = defineComponent({
  name: "AgentAccountInbox",
  props: {
    inbox: { type: Object as PropType<AccountInboxStore>, required: true },
    receiptTimeoutMs: Number,
  },
  setup(props) {
    const view = shallowRef(props.inbox.getSnapshot());
    watch(() => props.inbox, (inbox, _old, cleanup) => {
      const refresh = () => { view.value = inbox.getSnapshot(); };
      cleanup(inbox.subscribe(refresh));
      refresh();
    }, { immediate: true, flush: "sync" });
    return () => h("div", view.value.items.map(item => {
      const { key, origin, sessionId, executionEpoch, entry, actions } = item;
      const card = { sessionId, receiptTimeoutMs: props.receiptTimeoutMs };
      return h("div", { key }, [
        h("small", [origin, sessionId, entry.runId, executionEpoch].filter(Boolean).join(" · ")),
        entry.kind === "approval"
          ? h(ApprovalCard, { ...card, entry, resolveApproval: actions.resolveApproval })
          : h(InteractionCard, { ...card, entry, answer: actions.answer }),
      ]);
    }));
  },
});
