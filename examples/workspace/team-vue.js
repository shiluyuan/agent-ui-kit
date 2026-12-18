import { design } from "../design.js";
import {
  computed,
  createApp,
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  triggerRef,
  watch,
} from "vue";
import { AgentUI, useConversation } from "@shiluyuan/agent-ui-kit/vue";
import { isClosed } from "@shiluyuan/agent-ui-kit/core";
import { Conversation, cardLabels } from "./vue-conversation.js";
import { eventSource } from "./transport.js";
import { createTeam } from "./team.js";
import { teamView } from "./team-view.js";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./team.css";

// teamView keys each Thread by sessionId so its subscription and scroll
// position stay independent of the other members.
const Thread = defineComponent({
  props: ["sessionId", "name", "report"],
  setup(props) {
    const { sessionId, report } = props;
    const live = useConversation({ sessionId, source: eventSource(sessionId) });
    const runs = computed(() => [...live.value.state.runs.values()]);
    const active = computed(
      () => runs.value.find((run) => !isClosed(run.status)) ?? null,
    );
    const latest = computed(() => runs.value.at(-1) ?? null);
    watch(
      [
        () => live.value.connection,
        () => active.value?.id,
        () => active.value?.status,
        () => latest.value?.id,
        () => latest.value?.status,
      ],
      () =>
        report(sessionId, {
          connection: live.value.connection,
          active: active.value,
          latest: latest.value,
        }),
      { immediate: true },
    );
    return () =>
      h(Conversation, {
        class: "team-thread",
        live: live.value,
        assistant: props.name,
      });
  },
});

createApp({
  setup() {
    const team = shallowRef(createTeam());
    let off, dispose;
    onMounted(() => {
      off = team.value.subscribe(() => triggerRef(team));
      dispose = team.value.start();
    });
    onBeforeUnmount(() => {
      off();
      dispose();
    });
    return () =>
      h(
        AgentUI,
        {
          class: "studio-team",
          labels: cardLabels,
          theme: "light",
          density: "compact",
          preset: "standard",
          ...design?.ui,
        },
        () => teamView(h, Thread, team.value),
      );
  },
}).mount("#root");
