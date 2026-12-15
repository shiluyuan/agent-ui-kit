import { useCallback, useEffect, useRef, useState } from "react";
import { createAction, initialAction, type Outcome } from "../core/actions.js";
export type {
  Actions,
  AttachmentRef,
  Capabilities,
  Outcome,
} from "../core/actions.js";
export function useAction(receiptTimeoutMs?: number) {
  const [state, set] = useState(initialAction);
  const controller = useRef<ReturnType<typeof createAction> | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.dispose();
      controller.current = null;
    };
  }, []);
  const perform = useCallback(
    (key: string, action: (id: string) => Outcome, waitForEvent = true) => {
      if (!mounted.current) return Promise.resolve(false);
      const dispatch = (controller.current ??= createAction(set));
      return dispatch(key, action, waitForEvent, receiptTimeoutMs);
    },
    [receiptTimeoutMs],
  );
  return {
    perform,
    canSubmit: (key: string) => controller.current?.canSubmit(key) ?? true,
    ...state,
    busy: state.status === "submitting" || state.status === "accepted",
  };
}
