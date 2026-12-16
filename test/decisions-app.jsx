import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import { compareLines } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/decisions.css";
const initial = { answers: [], titles: ["Review", "Verify"], selected: [0, 1] };
const fields = [
  { kind: "text", prompt: "Name" },
  { kind: "single", prompt: "Scope", options: ["One", "Two"] },
  { kind: "multiple", prompt: "Tools", options: ["Edit", "Read"] },
];
const changes = compareLines("a\nm\nb", "<img src=x>\nm\nc");
function render(kit, make, state, write) {
  const change = (k) => (v) => write({ ...state, [k]: v });
  const items = state.titles.map((title, i) => ({
    title,
    owner: ["Lee", "Sam"][i],
    status: "Paused",
  }));
  return make("form", {}, [
    make(kit.DecisionFields, {
      key: "form",
      fields,
      answers: state.answers,
      onChange: change("answers"),
    }),
    make(kit.TeamPlan, { key: "plan", items, onChange: change("titles") }),
    make(kit.ChangeReview, {
      key: "diff",
      changes,
      selected: state.selected,
      onChange: change("selected"),
    }),
    make("output", { key: "result", hidden: true }, JSON.stringify(state)),
  ]);
}
if (location.search === "?react") {
  function Example() {
    return render(R, React.createElement, ...useState(initial));
  }
  createRoot(document.querySelector("main")).render(<Example />);
} else
  createApp({
    setup() {
      const state = ref(initial);
      return () =>
        render(V, h, state.value, (v) => {
          state.value = v;
        });
    },
  }).mount("main");
