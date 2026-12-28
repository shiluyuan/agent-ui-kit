import { defineComponent, h, shallowRef, watch, type DefineComponent, type PropType } from "vue";
import {
  promptInjectionLabels, promptInjectionMessage, type PromptInjectionController,
} from "../core/prompt-injection.js";

export interface PromptInjectionProps {
  controller: PromptInjectionController;
  disabled?: boolean;
  labels?: Partial<typeof promptInjectionLabels>;
}

export const PromptInjection: DefineComponent<PromptInjectionProps> = defineComponent({
  name: "PromptInjection",
  props: {
    controller: { type: Object as PropType<PromptInjectionController>, required: true },
    disabled: Boolean,
    labels: Object as PropType<PromptInjectionProps["labels"]>,
  },
  setup(props) {
    const state = shallowRef(props.controller.getSnapshot());
    const text = shallowRef("");
    watch(() => props.controller, (controller, _, cleanup) => {
      text.value = "";
      state.value = controller.getSnapshot();
      cleanup(controller.subscribe(() => { state.value = controller.getSnapshot(); }));
    }, { immediate: true, flush: "sync" });
    return () => {
      const copy = { ...promptInjectionLabels, ...props.labels };
      const locked = !!props.disabled || !!state.value.pending || !!state.value.closed;
      return h("section", { class: "auk-prompt-injection", "data-status": state.value.status, "aria-label": copy.title }, [
        h("label", [h("span", copy.title), h("textarea", {
          value: text.value, disabled: locked, placeholder: copy.placeholder,
          onInput: (event: Event) => { text.value = (event.currentTarget as HTMLTextAreaElement).value; },
        })]),
        h("div", { class: "auk-prompt-injection-actions" }, [
          h("button", {
            type: "button", class: "auk-primary", disabled: locked || !text.value.trim(),
            onClick: () => { if (props.controller.submit(text.value)) text.value = ""; },
          }, copy.submit),
          h("small", { role: "status" }, promptInjectionMessage(state.value, copy)),
        ]),
      ]);
    };
  },
});
