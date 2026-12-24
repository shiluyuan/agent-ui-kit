import { defineComponent, h, shallowRef, watch, type DefineComponent, type PropType } from "vue";
import type { PromptInjectionController } from "../core/prompt-injection.js";
export interface PromptInjectionProps { controller: PromptInjectionController; disabled?: boolean; labels?: Partial<{ title: string; placeholder: string; submit: string; submitting: string; accepted: string; deferred: string; unconfirmed: string; error: string }>; }
const defaults = { title: "Add to current prompt", placeholder: "Tell the agent something to consider…", submit: "Insert now", submitting: "Sending to the current prompt…", accepted: "Added to the current prompt", deferred: "Accepted, waiting for the next model step", unconfirmed: "Delivery is unconfirmed. Check status before retrying.", error: "Could not add to the current prompt" };
export const PromptInjection: DefineComponent<PromptInjectionProps> = defineComponent({
  name: "PromptInjection",
  props: { controller: { type: Object as PropType<PromptInjectionController>, required: true }, disabled: Boolean, labels: Object as PropType<PromptInjectionProps["labels"]> },
  setup(props) {
    const state = shallowRef(props.controller.getSnapshot());
    const text = shallowRef("");
    watch(() => props.controller, (controller, _, cleanup) => { state.value = controller.getSnapshot(); cleanup(controller.subscribe(() => { state.value = controller.getSnapshot(); })); }, { immediate: true, flush: "sync" });
    return () => {
      const copy = { ...defaults, ...props.labels }, status = state.value.status;
      const locked = !!props.disabled || status === "submitting" || status === "unconfirmed";
      const message = status === "submitting" ? copy.submitting : status === "accepted" ? copy.accepted : status === "deferred" ? copy.deferred : status === "unconfirmed" ? copy.unconfirmed : status === "error" ? state.value.error || copy.error : "";
      return h("section", { class: "auk-prompt-injection", "data-status": status, "aria-label": copy.title }, [
        h("label", [h("span", copy.title), h("textarea", { value: text.value, disabled: locked, placeholder: copy.placeholder, onInput: (event: Event) => { text.value = (event.currentTarget as HTMLTextAreaElement).value; } })]),
        h("div", { class: "auk-prompt-injection-actions" }, [h("button", { type: "button", class: "auk-primary", disabled: locked || !text.value.trim(), onClick: () => { if (props.controller.submit(text.value)) text.value = ""; } }, copy.submit), h("small", { role: "status" }, message)])
      ]);
    };
  },
});
