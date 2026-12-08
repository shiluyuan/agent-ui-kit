import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import type { Entry, Detail } from "../core/index.js";
import { useCardSettings } from "./card-settings.js";

type Props = { entry: Extract<Entry, { kind: "usage" }>; mode?: Detail };
export const UsageCard: DefineComponent<Props> = defineComponent({
  name: "AgentUsageCard",
  props: {
    entry: { type: Object as PropType<Props["entry"]>, required: true },
    mode: String as PropType<Detail>,
  },
  setup(props) {
    const settings = useCardSettings();
    return () => {
      const { display, labels } = settings.value;
      const mode = props.mode ?? display.usage;
      if (mode === "hidden") return null;
      const { scope, counts } = props.entry.value;
      const fields = Object.entries(counts);
      return h("details", { class: "auk-process", open: mode === "detailed" }, [
        h("summary", (labels.usage ?? "Usage") + " · " + scope),
        fields.length
          ? h(
              "dl",
              fields.map(([key, value]) =>
                h("div", { key }, [
                  h("dt", key),
                  h("dd", value ?? labels.unknown),
                ]),
              ),
            )
          : h("p", labels.unknown),
      ]);
    };
  },
});
