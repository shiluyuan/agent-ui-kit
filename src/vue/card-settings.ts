import {
  computed,
  inject,
  provide,
  type ComputedRef,
  type InjectionKey,
} from "vue";

import {
  resolveDisplay,
  type Display,
  type PresentationOptions,
} from "../core/presentation.js";
export type CardDisplay = Pick<Display, "reasoning" | "tools" | "artifacts">;
export interface CardLabels {
  answer?: string;
  pending?: string;
  summary: string;
  output: string;
  artifact: string;
  unknown: string;
}
type Settings = {
  nested: boolean;
  display: Display;
  labels: CardLabels & { answer: string; pending: string };
};
const defaults: Settings = {
  nested: false,
  display: resolveDisplay(),
  labels: {
    answer: "Submit answer",
    pending: "Awaiting confirmation",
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
export function provideCardSettings(
  props: PresentationOptions & {
    labels?: Partial<CardLabels>;
  },
) {
  const parent = useCardSettings();
  provide(
    key,
    computed(() => ({
      nested: true,
      display: resolveDisplay(props, parent.value.display),
      labels: { ...parent.value.labels, ...props.labels },
    })),
  );
  return parent;
}
