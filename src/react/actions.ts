import { useState } from "react";
import { createAction, initialAction } from "../core/actions.js";
export type {
  Actions,
  AttachmentRef,
  Capabilities,
  Outcome,
} from "../core/actions.js";
export function useAction() {
  const [state, set] = useState(initialAction);
  const [perform] = useState(() => createAction(set));
  return {
    perform,
    ...state,
    busy: state.status === "submitting" || state.status === "accepted",
  };
}
