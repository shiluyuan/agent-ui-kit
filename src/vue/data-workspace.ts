import {
  defineComponent,
  type DefineComponent,
  h,
  ref,
  watchEffect,
  type PropType,
} from "vue";
import {
  mountDataWorkspace,
  type WorkspaceOptions,
} from "../workspace/index.js";
export const DataWorkspace: DefineComponent<{ options: WorkspaceOptions }> =
  defineComponent({
    name: "DataWorkspace",
    props: {
      options: { type: Object as PropType<WorkspaceOptions>, required: true },
    },
    setup(props) {
      const root = ref<HTMLElement>();
      watchEffect(
        (cleanup) => {
          if (root.value)
            cleanup(mountDataWorkspace(root.value, props.options));
        },
        { flush: "post" },
      );
      return () => h("div", { ref: root });
    },
  });
