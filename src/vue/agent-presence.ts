import { defineComponent, h, type DefineComponent, type PropType } from "vue";
import { agentPresenceLabel, type AgentPresenceProps } from "../core/agent-presence.js";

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
        "data-phase": props.presence.phase,
        role: props.announce ? "status" : undefined,
      }, agentPresenceLabel(props));
    };
  },
});
