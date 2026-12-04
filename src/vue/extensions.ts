import { defineComponent, h, type PropType, type DefineComponent } from "vue";
import {
  extensionControls,
  type ExtensionListProps,
} from "../core/extensions.js";
export type { ExtensionListProps } from "../core/extensions.js";

export const ExtensionList: DefineComponent<ExtensionListProps> =
  defineComponent({
    name: "ExtensionList",
    props: {
      catalog: {
        type: Object as PropType<ExtensionListProps["catalog"]>,
        required: true,
      },
      selected: Array as PropType<ExtensionListProps["selected"]>,
      busy: Boolean,
      labels: Object as PropType<ExtensionListProps["labels"]>,
      formatReason: Function as PropType<ExtensionListProps["formatReason"]>,
      onSetEnabled: Function as PropType<ExtensionListProps["onSetEnabled"]>,
      onSetBotDefaults: Function as PropType<ExtensionListProps["onSetBotDefaults"]>,
      onSelect: Function as PropType<ExtensionListProps["onSelect"]>,
      onRegister: Function as PropType<ExtensionListProps["onRegister"]>,
      onRegisterPrompt: Function as PropType<
        ExtensionListProps["onRegisterPrompt"]
      >,
      promptValues: Object as PropType<ExtensionListProps["promptValues"]>,
      onPromptChange: Function as PropType<
        ExtensionListProps["onPromptChange"]
      >,
      onEdit: Function as PropType<ExtensionListProps["onEdit"]>,
      onRemove: Function as PropType<ExtensionListProps["onRemove"]>,
    },
    setup(props) {
      return () => {
        const controls = extensionControls(props);
        const button = (a: { label: string; run: () => void }) =>
          h(
            "button",
            { type: "button", disabled: props.busy, onClick: a.run },
            a.label,
          );
        return h("div", { class: "auk-extensions", "aria-busy": props.busy }, [
          ...controls.register.map(button),
          ...controls.missing.map(({ id, label, remove }) =>
            h("div", { key: id }, remove ? [button({ label: label + " · " + id, run: remove })] : id),
          ),
          ...controls.items.map(({ item, reason, switches, actions, fields }) =>
            h("fieldset", { key: item.id }, [
              h("legend", item.id + " · " + item.kind),
              h("div", item.description),
              reason ? h("small", reason) : null,
              ...switches.map((s) =>
                h("label", [
                  h("input", {
                    type: "checkbox",
                    checked: s.checked,
                    disabled: s.disabled,
                    onChange: (e: Event) =>
                      s.change((e.target as HTMLInputElement).checked),
                  }),
                  s.label,
                ]),
              ),
              ...fields.map((field) =>
                h("label", { key: field.name }, [
                  field.name,
                  h("input", {
                    value: field.value,
                    disabled: field.disabled,
                    onInput: (e: Event) =>
                      field.change((e.currentTarget as HTMLInputElement).value),
                  }),
                ]),
              ),
              ...actions.map(button),
            ]),
          ),
        ]);
      };
    },
  });
