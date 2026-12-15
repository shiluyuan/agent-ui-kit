import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import { agentPresenceLabels, type AgentPresenceProps } from "../core/agent-presence.js";

export const AgentPresence: DefineComponent<AgentPresenceProps> = defineComponent({
  name: "AgentPresence",
  props: {
    presence: { type: Object as PropType<AgentPresenceProps["presence"]>, required: true },
    labels: Object as PropType<AgentPresenceProps["labels"]>,
    announce: Boolean,
  },
  setup(props) {
    return () => {
      const { status } = props.presence;
      return h("small", {
        class: "auk-presence",
        "data-status": status,
        role: props.announce ? "status" : undefined,
      }, props.labels?.[status] ?? agentPresenceLabels[status]);
    };
  },
});
