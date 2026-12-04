import { inspectExtensionSelection, inspectBotExtensionSelection } from "@shiluyuan/agent-ui-kit/core";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import { ExtensionList as R } from "@shiluyuan/agent-ui-kit/react";
import { ExtensionList as V } from "@shiluyuan/agent-ui-kit/vue";
window.mountExtensions = (kind, catalog) => {
  const initial = { catalog, selected: [], promptValues: {}, busy: false };
  function props(state, set) {
    const options = {
      promptValues: Object.fromEntries(
        Object.entries(state.promptValues).filter(([id]) =>
          state.selected.includes(id),
        ),
      ),
    };
    window.previewSelection = () =>
      inspectExtensionSelection(state.catalog, state.selected, options);
    window.previewDefaults = () =>
      inspectBotExtensionSelection(state.catalog, undefined, options);
    async function change(op) {
      set({ ...state, busy: true });
      const next = await window.mutate(state.catalog.revision, op);
      const selected = state.selected.filter((id) =>
        next.items.some((i) => i.id === id && i.available),
      );
      set({ ...state, catalog: next, selected, busy: false });
    }
    return {
      ...state,
      onSetBotDefaults: (extensions) => change({ op: "setBotDefaults", extensions }),
      onSetEnabled: (id, enabled) => change({ op: "setEnabled", id, enabled }),
      onSelect: (id, use) => {
        const selected = use
          ? [...state.selected, id]
          : state.selected.filter((key) => key !== id);
        set({ ...state, selected });
      },
      onRegisterPrompt: () => change({ op: "register", kind: "prompt" }),
      onPromptChange: (id, name, value) =>
        set({
          ...state,
          promptValues: {
            ...state.promptValues,
            [id]: { ...state.promptValues[id], [name]: value },
          },
        }),
      onRegister: (kind) => change({ op: "register", kind }),
    };
  }
  if (kind === "vue")
    createApp({
      setup() {
        const s = ref(initial);
        return () =>
          h(
            V,
            props(s.value, (v) => (s.value = v)),
          );
      },
    }).mount("#root");
  else {
    function App() {
      const [s, set] = useState(initial);
      return <R {...props(s, set)} />;
    }
    createRoot(document.getElementById("root")).render(<App />);
  }
};
