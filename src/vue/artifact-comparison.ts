import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import {
  readArtifactComparison,
  type ComparisonProps,
} from "../core/artifact-comparison.js";
import { useEntryAction } from "./entry-action.js";

export const ArtifactComparisonCard: DefineComponent<ComparisonProps> =
  defineComponent({
    name: "ArtifactComparisonCard",
    props: {
      entry: {
        type: Object as PropType<ComparisonProps["entry"]>,
        required: true,
      },
      sessionId: { type: String, required: true },
      compact: Boolean,
      openArtifact: Function as PropType<ComparisonProps["openArtifact"]>,
      versionLabel: Function as PropType<ComparisonProps["versionLabel"]>,
    },
    setup(p) {
      const { state, perform } = useEntryAction(() =>
        JSON.stringify([p.sessionId, p.entry.key]),
      );
      return () => {
        const card = readArtifactComparison(p.entry);
        if (!card) return p.entry.value.fallback;
        const body = h(
          "ul",
          card.changes.map((text, i) => h("li", { key: i }, text)),
        );
        return h(
          "article",
          { class: "auk-card", "data-phase": card.ready ? "ready" : "draft" },
          [
            ...(p.compact
              ? [h("details", [h("summary", card.title), body])]
              : [h("strong", card.title), body]),
            ...[card.from, card.to]
              .filter((v): v is number => v !== undefined)
              .map((v) => {
                const label = p.versionLabel?.(v) ?? "v" + v;
                return card.ready && p.openArtifact
                  ? h(
                      "button",
                      {
                        type: "button",
                        key: v,
                        disabled: state.value.status === "submitting",
                        onClick: () =>
                          perform(
                            String(v),
                            () =>
                              p.openArtifact?.({
                                sessionId: p.sessionId,
                                artifactId: card.artifactId,
                                version: v,
                              }),
                            false,
                          ),
                      },
                      label,
                    )
                  : h("span", { key: v }, " " + label + " ");
              }),
            state.value.error
              ? h("span", { role: "alert" }, state.value.error)
              : null,
          ],
        );
      };
    },
  });
