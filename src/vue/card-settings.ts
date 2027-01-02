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
import { resolveAppearance, type Appearance } from "../core/appearance.js";
import type { AgentUIProfile } from "../core/profile-system.js";
export type CardDisplay = Pick<Display, "reasoning" | "tools" | "artifacts">;
export interface CardLabels {
  input?: string;
  send?: string;
  steer?: string;
  attach?: string;
  removeAttachment?: string;
  stop?: string;
  agents?: string;
  ended?: string;
  unconfirmed?: string;
  retry?: string;
  answer?: string;
  pending?: string;
  summary: string;
  output: string;
  artifact: string;
  unknown: string;
  usage?: string;
}
type Settings = {
  nested: boolean;
  appearance: Appearance;
  display: Display;
  labels: CardLabels & { answer: string; pending: string };
};
const defaults: Settings = {
  nested: false,
  appearance: resolveAppearance(),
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
    appearance?: Partial<Appearance>;
    labels?: Partial<CardLabels>;
    profile?: AgentUIProfile;
  },
) {
  const parent = useCardSettings();
  provide(
    key,
    computed(() => ({
      nested: true,
      appearance: resolveAppearance(
        { ...props.profile?.ui.appearance, ...props.appearance },
        parent.value.appearance,
      ),
      display: resolveDisplay(
        {
          preset: props.preset ?? props.profile?.ui.preset,
          display: { ...props.profile?.ui.display, ...props.display },
        },
        parent.value.display,
      ),
      labels: { ...parent.value.labels, ...props.labels },
    })),
  );
  return parent;
}
