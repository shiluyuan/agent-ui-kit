import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import type { Actions, Entry } from "../core/index.js";
import { requestCardKey } from "../core/actions.js";
import { useEntryAction } from "./entry-action.js";
import { useCardSettings } from "./card-settings.js";

type ApprovalEntry = Extract<Entry, { kind: "approval" }>;
export const ApprovalCard: DefineComponent<{
  sessionId: string;
  entry: ApprovalEntry;
  receiptTimeoutMs?: number;
  resolveApproval?: Actions["resolveApproval"];
}> = defineComponent({
  name: "AgentApprovalCard",
  props: {
    sessionId: { type: String, required: true },
    entry: { type: Object as PropType<ApprovalEntry>, required: true },
    receiptTimeoutMs: Number,
    resolveApproval: Function as PropType<Actions["resolveApproval"]>,
  },
  setup(props, { slots }) {
    const settings = useCardSettings();
    const { state, perform, canSubmit } = useEntryAction(
      () => requestCardKey(props.sessionId, props.entry),
      () => props.receiptTimeoutMs,
    );
    return () => {
      const { entry, resolveApproval } = props;
      const { labels } = settings.value;
      const { status, error } = state.value;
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
                      disabled: !canSubmit(option.id),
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
          entry.status === "pending" && status === "accepted"
            ? h("small", { role: "status" }, labels.pending)
            : null,
          entry.status === "pending" && status === "unconfirmed"
            ? h("span", { role: "alert" }, labels.unconfirmed ?? "Delivery unconfirmed")
            : null,
          error && entry.status === "pending"
            ? h("span", { role: "alert" }, error)
            : null,
        ],
      );
    };
  },
});
