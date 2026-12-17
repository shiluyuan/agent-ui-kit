import {
  defineComponent,
  h,
  shallowRef,
  type DefineComponent,
  type PropType,
  type VNode,
} from "vue";
import {
  capabilityScopeKey,
  createCapabilityFilter,
  renderCapabilityCenter,
  type CapabilityCenterProps,
} from "../core/capabilities.js";
import type { Render } from "../core/decision-views.js";

export { capabilityZhCN } from "../core/capabilities.js";
export type * from "../core/capabilities.js";

const props = {
  report: {
    type: Object as PropType<CapabilityCenterProps["report"]>,
    required: true as const,
  },
  labels: Object as PropType<CapabilityCenterProps["labels"]>,
  busy: Boolean,
  actions: Function as PropType<CapabilityCenterProps["actions"]>,
  onAction: Function as PropType<CapabilityCenterProps["onAction"]>,
};

const render: Render<VNode> = (tag, attrs, ...children) =>
  h(tag, attrs, children);

const ScopedCenter = defineComponent({
  name: "ScopedCapabilityCenter",
  props,
  setup(options) {
    const filter = shallowRef(createCapabilityFilter());
    return () =>
      renderCapabilityCenter(render, options, filter.value, (next) => {
        filter.value = next;
      });
  },
});

export const CapabilityCenter: DefineComponent<CapabilityCenterProps> =
  defineComponent({
    name: "CapabilityCenter",
    props,
    setup(options) {
      // Keep filters and open details on refresh, reset both when switching scope.
      return () =>
        h(ScopedCenter, {
          ...options,
          key: capabilityScopeKey(options.report),
        });
    },
  });
