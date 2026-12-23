import { defineComponent, h, shallowRef, watch, type DefineComponent, type PropType } from "vue";
import { followupQueueView, type FollowupQueueProps } from "../core/followup-view.js";

export type { FollowupQueueProps } from "../core/followup-view.js";

export const FollowupQueue: DefineComponent<FollowupQueueProps> = defineComponent({
  name: "FollowupQueue",
  props: {
    queue: { type: Object as PropType<FollowupQueueProps["queue"]>, required: true },
    labels: Object as PropType<FollowupQueueProps["labels"]>,
  },
  setup(props) {
    const state = shallowRef(props.queue.getSnapshot());
    watch(() => props.queue, (queue, _, cleanup) => {
      state.value = queue.getSnapshot();
      cleanup(queue.subscribe(() => { state.value = queue.getSnapshot(); }));
    }, { immediate: true, flush: "sync" });
    let draggedId: string | null = null;
    return () => {
      const { queue, labels } = props;
      const { title, noItems, controls, rows, message, editor, edit } =
        followupQueueView(queue, state.value, labels);
      const buttons = (actions: typeof controls) => !actions.length ? null :
        h("div", { class: "auk-followup-actions" }, actions.map(({ action, label, disabled, run }) =>
          h("button", { type: "button", key: action, "data-action": action, disabled, onClick: run }, label)));
      return h("section", { class: "auk-followups", "aria-label": title, "data-status": state.value.status }, [
        h("header", [h("strong", title + " (" + rows.length + ")"), buttons(controls)]),
        h("small", { role: "status" }, message),
        editor && h("div", [
          h("textarea", { "aria-label": edit, value: editor.text, disabled: editor.disabled,
            onInput: (e: Event) => queue.changeDraft((e.currentTarget as HTMLTextAreaElement).value) }),
          buttons(editor.actions),
        ]),
        !rows.length ? h("small", noItems) : h("ol", rows.map(({ item, note, actions }) => {
          const canDrag = queue.writable && !state.value.pending && !state.value.draft &&
            item.availability === "ready";
          return h("li", {
            key: item.id,
            draggable: canDrag,
            "data-draggable": canDrag ? "true" : "false",
            onDragstart: (event: DragEvent) => {
              if (!canDrag) { event.preventDefault(); return; }
              draggedId = item.id;
              event.dataTransfer?.setData("text/plain", item.id);
              if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
            },
            onDragover: (event: DragEvent) => {
              if (draggedId && canDrag) {
                event.preventDefault();
                if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
              }
            },
            onDrop: (event: DragEvent) => {
              event.preventDefault();
              const sourceId = draggedId;
              draggedId = null;
              if (!sourceId || sourceId === item.id) return;
              const toIndex = rows.findIndex((row) => row.item.id === item.id);
              if (toIndex >= 0)
                queue.dispatch({ type: "move", itemId: sourceId, toIndex }, state.value.snapshot.revision);
            },
            onDragend: () => { draggedId = null; },
          }, [
            h("div", item.text),
            ...item.attachments?.map((a) => h("small", a.label)) ?? [],
            note && h("small", note),
            buttons(actions),
          ]);
        })),
      ]);
    };
  },
});
