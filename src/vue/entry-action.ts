import { shallowRef, watch } from "vue";
import { createAction, initialAction } from "../core/actions.js";

// Ignore late replies when a keyed card is replaced or its component is unmounted.
export function useEntryAction(identity: () => string) {
  const state = shallowRef(initialAction);
  let perform: ReturnType<typeof createAction>;
  watch(
    identity,
    (_value, _old, cleanup) => {
      let active = true;
      cleanup(() => {
        active = false;
      });
      state.value = initialAction;
      perform = createAction((next) => {
        if (active) state.value = next;
      });
    },
    { immediate: true, flush: "sync" },
  );
  return {
    state,
    perform: (...args: Parameters<typeof perform>) => perform(...args),
  };
}
