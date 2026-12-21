import {
  defineComponent,
  type DefineComponent,
  h,
  type PropType,
  type VNode,
} from "vue";
import {
  renderSingleAgentBar,
  type SingleAgentBarProps,
} from "../core/single-agent.js";
export type {
  SingleAgentBarProps,
  SingleAgentView,
  SingleAgentAction,
} from "../core/single-agent.js";
export const SingleAgentBar: DefineComponent<SingleAgentBarProps> =
  defineComponent({
    name: "SingleAgentBar",
    props: {
      view: {
        type: Object as PropType<SingleAgentBarProps["view"]>,
        required: true,
      },
      busy: Boolean,
      onChange: {
        type: Function as PropType<SingleAgentBarProps["onChange"]>,
        required: true,
      },
    },
    setup(props) {
      return () =>
        renderSingleAgentBar<VNode>(
          (tag, attrs, ...children) => h(tag, attrs, children),
          props,
        );
    },
  });
