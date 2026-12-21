import {
  computed,
  defineComponent,
  type DefineComponent,
  h,
  onMounted,
  onUnmounted,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
  type PropType,
  type VNode,
} from "vue";
import {
  subscribeTypography,
  typographyPreference,
  type TypographyInput,
  type TypographyPreference,
} from "../core/typography.js";
import {
  renderTypographyEditor,
  type TypographyEditorProps,
} from "../core/typography-editor.js";
export type { TypographyEditorProps } from "../core/typography-editor.js";
export function useTypography(
  scope: MaybeRefOrGetter<string>,
  fallback: MaybeRefOrGetter<TypographyInput> = "chat",
) {
  const revision = shallowRef(0);
  let stop: (() => void) | undefined;
  onMounted(() => {
    stop = subscribeTypography(() => revision.value++);
    revision.value++;
  });
  onUnmounted(() => stop?.());
  return computed(() => {
    void revision.value;
    return typographyPreference(toValue(scope), toValue(fallback));
  });
}
export const TypographyEditor: DefineComponent<TypographyEditorProps> =
  defineComponent({
    name: "TypographyEditor",
    props: {
      preference: {
        type: Object as PropType<TypographyPreference>,
        required: true,
      },
      resetLabel: String,
    },
    setup(props) {
      const message = shallowRef("");
      return () =>
        renderTypographyEditor<VNode>(
          (tag, attrs, ...children) => h(tag, attrs, children),
          props,
          message.value,
          (m) => (message.value = m),
        );
    },
  });
