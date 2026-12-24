import { followupBatchBlock, type FollowupQueueController, type FollowupQueueState, type FollowupIntent } from "./followup-queue.js";

const labels = {
  title: "Follow-ups", pause: "Pause queue", resume: "Resume queue",
  batch: "Send together", edit: "Edit", save: "Save", cancel: "Cancel edit",
  earlier: "Move up", later: "Move down", insert: "Move to front", withdraw: "Withdraw", send: "Send",
  check: "Check status", paused: "Queue paused", noItems: "No queued messages",
  pending: "Waiting for confirmation", unconfirmed: "Delivery unconfirmed. Check the original request.",
  conflict: "Queue changed. Review the latest version.", rejected: "Request declined",
  editing: "Editing", incomplete: "Load the full queue to make changes", blocked: "Unavailable",
  dispatching: "Sending", empty: "Empty message", tooFew: "Select at least two messages",
  workspace: "Different workspaces", model: "Different models", attachments: "Different attachment permissions",
  policy: "Batch sending unavailable",
};
export type FollowupQueueLabels = typeof labels;
export interface FollowupQueueProps {
  queue: FollowupQueueController;
  labels?: Partial<FollowupQueueLabels>;
}

interface Button {
  action: string;
  label: string;
  disabled: boolean;
  run: () => void;
}

/** Shared control model keeps capability, draft and pending guards identical in both bindings. */
export function followupQueueView(queue: FollowupQueueController, state: FollowupQueueState,
    overrides?: Partial<FollowupQueueLabels>) {
  const copy = { ...labels, ...overrides };
  const { snapshot, status, draft, pending } = state;
  const { items, revision, paused } = snapshot;
  const locked = !snapshot.complete || !!pending || !!draft;
  const button = (action: keyof FollowupQueueLabels, disabled: boolean, run: () => void): Button =>
    ({ action, label: copy[action], disabled, run });
  const control = (action: keyof FollowupQueueLabels, intent: FollowupIntent, disabled = false) =>
    button(action, locked || disabled, () => queue.dispatch(intent, revision));
  const controls: Button[] = [];
  const block = followupBatchBlock(snapshot);
  if (queue.writable) {
    const type = paused ? "resume" : "pause";
    controls.push(control(type, { type }));
    if (items.length > 1)
      controls.push(control("batch", { type: "send", itemIds: items.map((i) => i.id) }, !!block));
  }
  if (status === "unconfirmed" && queue.canCheck)
    controls.push(button("check", false, queue.check));
  const rows = items.map((item, index) => {
    const { id: itemId, availability } = item;
    const available = availability === "ready";
    const actions = queue.writable ? [
      button("edit", locked || !available, () => queue.edit(itemId, revision)),
      control("earlier", { type: "move", itemId, toIndex: index - 1 },
        !available || items[index - 1]?.availability !== "ready"),
      control("later", { type: "move", itemId, toIndex: index + 1 },
        !available || items[index + 1]?.availability !== "ready"),
      control("insert", { type: "move", itemId, toIndex: 0 },
        !available || index === 0),
      control("withdraw", { type: "withdraw", itemId }, !available),
      control("send", { type: "send", itemIds: [itemId] },
        !available || paused || (!item.text.trim() && !item.attachments?.length)),
    ] : [];
    return { item, actions, note: availability && availability !== "ready" ? copy[availability] : "" };
  });
  const editing = draft && items.find((item) => item.id === draft.itemId);
  const editor = draft && {
    text: draft.text,
    disabled: !!pending || revision !== draft.revision,
    actions: [
      button("save", !!pending || revision !== draft.revision || !editing ||
          draft.text === editing.text || (!draft.text.trim() && !editing.attachments?.length),
        () => queue.dispatch({ type: "edit", itemId: draft.itemId, text: draft.text }, draft.revision)),
      button("cancel", !!pending, queue.cancelEdit),
    ],
  };
  return {
    title: copy.title, edit: copy.edit, noItems: copy.noItems, rows, controls, editor,
    message: status !== "idle" ? copy[status] : paused ? copy.paused :
      !snapshot.complete ? copy.incomplete : queue.writable && items.length > 1 && block ? copy[block] : "",
  };
}
