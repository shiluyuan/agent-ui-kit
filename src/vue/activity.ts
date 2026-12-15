import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import type { Detail, Entry } from "../core/index.js";
import { useCardSettings } from "./card-settings.js";

export interface ActivityCardProps {
  entry: Extract<Entry, { kind: "activity" }>;
  mode?: Detail;
}

export const ActivityCard: DefineComponent<ActivityCardProps> = defineComponent({
  name: "AgentActivityCard",
  props: {
    entry: { type: Object as PropType<ActivityCardProps["entry"]>, required: true },
    mode: String as PropType<Detail>,
  },
  setup(props) {
    const settings = useCardSettings();
    return () => {
      const mode = props.mode ?? settings.value.display.activities;
      if (mode === "hidden") return null;
      const { title, status, steps, completed, total } = props.entry.value;
      const counted = total !== undefined && completed !== undefined;
      return h("details", { class: "auk-card auk-activity", open: mode === "detailed" }, [
        h("summary", [
          title + " ", h("small", { "data-status": status }, status),
          counted && h("span", { class: "auk-activity-count" }, ` ${completed} / ${total}`),
        ]),
        props.entry.value.explanation && h("p", props.entry.value.explanation),
        counted && completed <= total && h("progress", { "aria-label": title, value: completed, max: total }),
        !!steps?.length && h("ol", steps.map(s => h("li", { key: s.id }, [
          s.label + " ", h("small", { "data-status": s.status }, s.status),
        ]))),
      ]);
    };
  },
});
