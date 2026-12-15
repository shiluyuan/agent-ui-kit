import { defineComponent, h, onMounted, onUnmounted, shallowRef, watch, type DefineComponent, type PropType } from "vue";
import type { AccountInboxItem, AccountInboxProps, AccountInboxStore } from "../core/account-inbox.js";
import { ApprovalCard } from "./approval-card.js";
import { InteractionCard } from "./interaction-card.js";
import { useEntryAction } from "./entry-action.js";
import { useCardSettings } from "./card-settings.js";

export type { AccountInboxProps } from "../core/account-inbox.js";
const Request = defineComponent({
  props: {
    item: { type: Object as PropType<AccountInboxItem>, required: true },
    receiptTimeoutMs: Number,
  },
  setup(props) {
    const settings = useCardSettings();
    const recovery = () => props.item.recover(props.receiptTimeoutMs);
    const initial = recovery();
    const action = useEntryAction(() => props.item.key, () => props.receiptTimeoutMs);
    const waiting = shallowRef(!!initial?.remainingMs);
    let timer: ReturnType<typeof setTimeout>;
    onMounted(() => {
      if (initial?.remainingMs)
        timer = setTimeout(() => { waiting.value = false; }, initial.remainingMs);
    });
    onUnmounted(() => clearTimeout(timer));
    return () => {
      const { sessionId, entry, actions, key } = props.item;
      const card = { sessionId, receiptTimeoutMs: props.receiptTimeoutMs };
      const pending = initial && recovery();
      if (!pending) return entry.kind === "approval"
        ? h(ApprovalCard, { ...card, entry, resolveApproval: actions.resolveApproval })
        : h(InteractionCard, { ...card, entry, answer: actions.answer });
      const { status, error } = action.state.value;
      const { labels } = settings.value;
      return h("section", { class: "auk-card", "data-kind": entry.kind }, [
        h("strong", entry.request.title), h("p", pending.summary),
        waiting.value || status === "submitting" || status === "accepted"
          ? h("small", { role: "status" }, labels.pending)
          : [
              h("span", { role: "alert" }, error || labels.unconfirmed || "Delivery unconfirmed"),
              h("button", { type: "button", onClick: () => action.perform(key, pending.retry) },
                labels.retry ?? "Try again"),
            ],
      ]);
    };
  },
});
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
    return () => h("div", view.value.items.map(item => h("div", { key: item.key }, [
      h("small", [item.origin, item.sessionId, item.entry.runId, item.executionEpoch].filter(Boolean).join(" · ")),
      h(Request, { item, receiptTimeoutMs: props.receiptTimeoutMs }),
    ])));
  },
});
