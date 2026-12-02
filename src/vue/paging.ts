import { computed, shallowRef, toValue, watch, type Directive, type MaybeRefOrGetter } from "vue";
import { selectTimeline, type ConversationState, type TimelineOptions } from "../core/index.js";
import { rememberPosition } from "../dom/reading-position.js";
import { useCardSettings } from "./card-settings.js";

export function usePagedTimeline(
  state: MaybeRefOrGetter<ConversationState>,
  pageSize: MaybeRefOrGetter<number>,
  options: MaybeRefOrGetter<Omit<TimelineOptions, "limit" | "fromKey">> = {},
) {
  const settings = useCardSettings();
  const anchor = shallowRef<string>();
  watch([() => toValue(state).sessionId, () => toValue(pageSize)], () => { anchor.value = undefined; }, { flush: "sync" });
  const timeline = computed(() => selectTimeline(toValue(state), {
    ...toValue(options), limit: toValue(pageSize), fromKey: anchor.value,
  }, settings.value.display));
  function showEarlier() {
    if (timeline.value.previousPageKey) anchor.value = timeline.value.previousPageKey;
  }
  return { timeline, showEarlier };
}

const positions = new WeakMap<HTMLElement, () => void>();
export const vTimelineAnchor: Directive<HTMLElement, string> = {
  beforeUpdate(el, binding) {
    positions.delete(el);
    if (binding.value !== binding.oldValue) return;
    const restore = rememberPosition(el);
    if (restore) positions.set(el, restore);
  },
  updated(el) {
    positions.get(el)?.();
    positions.delete(el);
  },
};
