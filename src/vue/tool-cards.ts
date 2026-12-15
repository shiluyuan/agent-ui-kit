import {
  computed, defineComponent, h, ref, type DefineComponent, type PropType, type VNodeChild,
} from "vue";
import {
  resolveToolCard,
  sortToolTable,
  toolCardLabels,
  toolCardText,
  toolTablePage,
  type ToolCard,
  type ToolCardEntry,
  type ToolCardOptions,
  type ToolTableView,
} from "../core/tool-cards.js";
import { useCardSettings } from "./card-settings.js";

export interface ToolOutputCardProps extends ToolCardOptions {
  renderCustom?: (entry: ToolCardEntry) => VNodeChild;
}

const outputProps = {
  entry: { type: Object as PropType<ToolCardEntry>, required: true },
  sessionId: { type: String, required: true },
  registry: { type: Object as PropType<ToolCardOptions["registry"]>, required: true },
  openResource: Function as PropType<ToolCardOptions["openResource"]>,
  labels: Object as PropType<ToolCardOptions["labels"]>,
  renderCustom: Function as PropType<ToolOutputCardProps["renderCustom"]>,
} as const;

export const ToolOutputCard: DefineComponent<ToolOutputCardProps> = defineComponent({
  name: "AgentToolOutputCard",
  props: outputProps,
  setup(p, { slots }) {
    const resolved = computed(() => resolveToolCard(p));
    return () => {
      const card = resolved.value;
      const key = JSON.stringify([p.sessionId, p.entry.key, p.entry.name, card.kind, "request" in card && card.request]);
      return h(Output, { ...p, card, key }, slots);
    };
  },
});

const Output = defineComponent({
  props: { ...outputProps, card: { type: Object as PropType<ToolCard>, required: true } },
  setup(p, { slots }) {
    const settings = useCardSettings();
    const view = ref<ToolTableView>({ page: 0 });
    const state = ref<"idle" | "busy" | "failed">("idle");
    return () => {
      const { card, entry } = p;
      const output = settings.value.labels.output;
      const text = { ...toolCardLabels, ...p.labels };
      const fallback = () => h("pre", { "aria-label": output }, toolCardText(entry.output));
      if (card.kind === "text") return fallback();
      if (card.kind === "custom") {
        try {
          return slots.custom?.({ entry }) ?? p.renderCustom?.(entry) ?? fallback();
        } catch {
          return fallback();
        }
      }
      const root = { class: "auk-tool-card", "data-card": card.kind };
      if (card.kind === "table") {
        const { rows, page, pages } = toolTablePage(card, view.value);
        const headers = card.columns.map((name, i) => {
          const order = view.value.column === i ? view.value.direction : undefined;
          return h("th", { key: name, scope: "col", "aria-sort": order }, [
            h("button", {
              type: "button", onClick: () => { view.value = sortToolTable(view.value, i); },
            }, [
              name, h("span", { "aria-hidden": "true" }, !order ? " ↕" : order === "ascending" ? " ↑" : " ↓"),
            ]),
          ]);
        });
        const pageButton = (target: number, label: string) => h("button", {
          type: "button", disabled: target < 0 || target >= pages,
          onClick: () => { view.value = { ...view.value, page: target }; },
        }, label);
        return h("div", root, [
          h("div", { class: "auk-tool-scroll", role: "region", "aria-label": card.title ?? output, tabindex: 0 }, [
            h("table", [
              card.title && h("caption", card.title),
              h("thead", [h("tr", headers)]),
              h("tbody", rows.length
                ? rows.map((row, i) => h("tr", { key: i }, row.map((v, j) => h("td", { key: j }, String(v ?? "—")))))
                : [h("tr", [h("td", { colspan: card.columns.length }, text.empty)])]),
            ]),
          ]),
          pages > 1 && h("div", { class: "auk-tool-pages" }, [
            pageButton(page - 1, text.previous),
            h("span", { "aria-live": "polite" }, (page + 1) + " / " + pages),
            pageButton(page + 1, text.next),
          ]),
        ]);
      }
      if (card.kind === "chart") {
        return h("figure", { ...root, "aria-label": card.title ?? output }, [
          card.title && h("figcaption", card.title),
          h("ul", card.points.map(({ label, value, width }, i) => h("li", { key: i }, [
            h("span", label),
            h("span", { "aria-hidden": "true", class: "auk-tool-track" }, [
              h("span", { "data-negative": value < 0, style: { width } }),
            ]),
            h("span", String(value)),
          ]))),
        ]);
      }
      const open = async () => {
        if (!p.openResource || state.value === "busy") return;
        state.value = "busy";
        try {
          await p.openResource({ ...card.request });
          state.value = "idle";
        } catch {
          state.value = "failed";
        }
      };
      return h("div", root, [
        h("small", text[card.kind]), " ",
        p.openResource
          ? h("button", {
              type: "button", onClick: open,
              disabled: state.value === "busy", "aria-busy": state.value === "busy",
            }, card.title)
          : h("strong", card.title),
        state.value === "failed" && h("span", { role: "alert" }, text.openFailed),
      ]);
    };
  },
});
