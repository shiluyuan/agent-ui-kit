import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import { ExtensionList as R } from "@shiluyuan/agent-ui-kit/react";
import { ExtensionList as V } from "@shiluyuan/agent-ui-kit/vue";
window.mountExtensions = (kind, catalog) => {
  const initial = { catalog, selected: [], busy: false };
  function props(state, set) {
    async function change(op) {
      set({ ...state, busy: true });
      const next = await window.mutate(state.catalog.revision, op);
      const selected = state.selected.filter((id) =>
        next.items.some((i) => i.id === id && i.available),
      );
      set({ catalog: next, selected, busy: false });
    }
    return {
      ...state,
      onSetEnabled: (id, enabled) => change({ op: "setEnabled", id, enabled }),
      onSelect: (id, use) => {
        const selected = use ? [id] : [];
        window.selection = selected;
        set({ ...state, selected });
      },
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
