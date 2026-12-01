import {
  computed,
  inject,
  provide,
  type ComputedRef,
  type InjectionKey,
} from "vue";

export interface CardDisplay {
  reasoning: "hidden" | "collapsed" | "expanded";
  tools: "hidden" | "summary" | "detailed";
  artifacts: "hidden" | "link" | "card";
}
export interface CardLabels {
  summary: string;
  output: string;
  artifact: string;
  unknown: string;
}
type Settings = { display: CardDisplay; labels: CardLabels };
const defaults: Settings = {
  display: { reasoning: "collapsed", tools: "summary", artifacts: "card" },
  labels: {
    summary: "Public summary",
    output: "Output",
    artifact: "Open artifact",
    unknown: "Result unknown",
  },
};
const key: InjectionKey<ComputedRef<Settings>> = Symbol(
  "agent-ui-card-settings",
);
export function useCardSettings() {
  return inject(
    key,
    computed(() => defaults),
  );
}
export function provideCardSettings(props: {
  display?: Partial<CardDisplay>;
  labels?: Partial<CardLabels>;
}) {
  const parent = useCardSettings();
  provide(
    key,
    computed(() => ({
      display: { ...parent.value.display, ...props.display },
      labels: { ...parent.value.labels, ...props.labels },
    })),
  );
}
