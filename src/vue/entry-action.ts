import { shallowRef, watch } from "vue";
import { createAction, initialAction, type Outcome } from "../core/actions.js";

// Ignore late replies when a keyed card is replaced or its component is unmounted.
export function useEntryAction(
  identity: () => string,
  receiptTimeoutMs?: () => number | undefined,
) {
  const state = shallowRef(initialAction);
  let dispatch: ReturnType<typeof createAction>;
  watch(
    identity,
    (_value, _old, cleanup) => {
      state.value = initialAction;
      dispatch = createAction((next) => {
        state.value = next;
      });
      cleanup(dispatch.dispose);
    },
    { immediate: true, flush: "sync" },
  );
  return {
    state,
    canSubmit: (key: string) => dispatch.canSubmit(key),
    perform: (key: string, action: (id: string) => Outcome, waitForEvent = true) =>
      dispatch(key, action, waitForEvent, receiptTimeoutMs?.()),
  };
}
