import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import { draftSyncView, type DraftSyncIndicatorProps } from "../core/draft-view.js";

export type { DraftSyncIndicatorProps } from "../core/draft-view.js";

export const DraftSyncIndicator: DefineComponent<DraftSyncIndicatorProps> = defineComponent({
  name: "DraftSyncIndicator",
  inheritAttrs: false,
  props: {
    status: { type: String as PropType<DraftSyncIndicatorProps["status"]>, required: true },
    labels: Object as PropType<DraftSyncIndicatorProps["labels"]>,
    onReview: Function as PropType<() => void>,
    onRetry: Function as PropType<() => void>,
  },
  setup(props) {
    return () => {
      const { message, action } = draftSyncView(props);
      return h("span", { class: "auk-draft-sync", "data-status": props.status }, [
        h("span", { role: "status" }, message),
        action && h("button", { type: "button", onClick: () => action.run() }, action.label),
      ]);
    };
  },
});
