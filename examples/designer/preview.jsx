import { createRoot } from "react-dom/client";
import { createApp, h, shallowRef } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { Markdown } from "@shiluyuan/agent-ui-kit/vue/markdown";
function ReactPreview({ model: { ui, rows, process, evidence } }) {
  return (
    <R.AgentUI {...ui} theme="light">
      {process.preparing && <R.ProcessTimeline {...process} />}
      {rows.map((row) =>
        row.kind === "process" ? (
          <R.ProcessTimeline key={row.key} {...process} entries={row.entries} />
        ) : (
          <R.Message key={row.key} entry={row.entry} label="" />
        ),
      )}
      {evidence && (
        <R.ExecutionEvidence
          key={String(evidence.initiallyOpen)}
          {...evidence}
        />
      )}
    </R.AgentUI>
  );
}
function vuePreview({ ui, rows, process, evidence }, revision) {
  return h(
    V.AgentUI,
    { ...ui, theme: "light", key: revision },
    {
      default: () => [
        process.preparing && h(V.ProcessTimeline, { process }),
        ...rows.map((row) =>
          row.kind === "process"
            ? h(V.ProcessTimeline, {
                key: row.key,
                process: { ...process, entries: row.entries },
              })
            : h(
                V.Message,
                { key: row.key, entry: row.entry, label: "" },
                { default: () => [h(Markdown, { text: row.entry.text })] },
              ),
        ),
        evidence &&
          h(V.ExecutionEvidence, {
            evidence,
            key: String(evidence.initiallyOpen),
          }),
      ],
    },
  );
}
export function mount(node, framework) {
  if (framework === "react") {
    const root = createRoot(node);
    return {
      draw: (model, key) =>
        root.render(<ReactPreview key={key} model={model} />),
      dispose: () => root.unmount(),
    };
  }
  const frame = shallowRef(null);
  const app = createApp({
    setup: () => () => frame.value && vuePreview(...frame.value),
  });
  app.mount(node);
  return {
    draw: (model, key) => {
      frame.value = [model, key];
    },
    dispose: () => app.unmount(),
  };
}
