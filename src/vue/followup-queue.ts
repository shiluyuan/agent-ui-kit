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
        !rows.length ? h("small", noItems) : h("ol", rows.map(({ item, note, actions }) =>
          h("li", { key: item.id }, [
            h("div", item.text),
            ...item.attachments?.map((a) => h("small", a.label)) ?? [],
            note && h("small", note),
            buttons(actions),
          ]))),
      ]);
    };
  },
});
