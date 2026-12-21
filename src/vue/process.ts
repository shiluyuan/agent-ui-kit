import {
  defineComponent,
  type DefineComponent,
  h,
  ref,
  shallowRef,
  type PropType,
  type VNode,
} from "vue";
import type { Render } from "../core/decision-views.js";
import { processView, type ProcessProps } from "../core/process-view.js";
import {
  evidenceView,
  sqlCodeView,
  type EvidenceProps,
} from "../core/evidence.js";
export type {
  ProcessProps,
  ProcessOptions,
  ProcessTiming,
} from "../core/process-view.js";
export type { EvidenceProps, SqlEvidence } from "../core/evidence.js";
const render: Render<VNode> = (tag, props, ...children) =>
  h(tag, props, children);
export const ProcessTimeline: DefineComponent<{ process: ProcessProps }> =
  defineComponent({
    name: "ProcessTimeline",
    props: {
      process: { type: Object as PropType<ProcessProps>, required: true },
    },
    setup(p) {
      const opened = shallowRef(new Map<string, boolean>());
      return () =>
        processView(render, p.process, opened.value, (k, v) => {
          opened.value = new Map(opened.value).set(k, v);
        });
    },
  });
export const SqlCode: DefineComponent<{ sql: string }> = defineComponent({
  name: "SqlCode",
  props: { sql: { type: String, required: true } },
  setup(p) {
    return () => sqlCodeView(render, p.sql);
  },
});
export const ExecutionEvidence: DefineComponent<{ evidence: EvidenceProps }> =
  defineComponent({
    name: "ExecutionEvidence",
    props: {
      evidence: { type: Object as PropType<EvidenceProps>, required: true },
    },
    setup(p) {
      const selection = ref<{ key: string; open: boolean }>();
      return () => {
        const key = JSON.stringify([
          p.evidence.state.sessionId,
          p.evidence.runId,
        ]);
        const open =
          selection.value?.key === key
            ? selection.value.open
            : (p.evidence.initiallyOpen ?? true);
        return evidenceView(render, p.evidence, open, () => {
          selection.value = { key, open: !open };
        });
      };
    },
  });
