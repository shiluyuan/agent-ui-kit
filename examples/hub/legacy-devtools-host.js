import { mountDevtools } from "../devtools/index.js";

mountDevtools();
for (let i = 1; i <= 8; i += 1) {
  window.dispatchEvent(new CustomEvent("agent:diagnostic", {
    detail: {
      session: "legacy-devtools",
      run: "demo-run",
      sequence: i,
      type: i === 1 ? "run.started" : i === 8 ? "run.completed" : "message.delta",
      delay: i * 24,
      source: i % 2 ? "live" : "history",
      status: i === 8 ? "succeeded" : "running",
    },
  }));
}
queueMicrotask(() => document.querySelector(".aid-toggle")?.click());
