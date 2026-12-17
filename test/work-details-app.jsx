import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createApp, h, ref } from "vue";
import * as R from "@shiluyuan/agent-ui-kit/react";
import * as V from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/work-details.css";

const long = "x".repeat(620);
const initial = {
  showDependencies: true, showTimeline: true,
  sources: [
    { id: "message:1", label: "上次确认的方案", text: "按渠道分组\n保留未分配项" },
    { id: "file:2", label: "订单明细 v2", text: long, canOpen: false },
  ],
  steps: [
    { id: "1", dependsOn: [], title: "读取订单明细", owner: "小满", startedAt: "2026-12-17T10:00:00.000Z", durationMs: 281, status: "succeeded",
      group: "并行分析", detail: "读取了 128 行" },
    { id: "2", dependsOn: [], title: "按渠道汇总", owner: "小川", startedAt: "2026-12-17T10:00:00.125Z", durationMs: 2765, status: "failed",
      detail: "缺少渠道信息", evidence: [{ label: "未分配订单", text: "<i>12</i>" + long }], group: "并行分析" },
    { id: "3", dependsOn: ["1", "2"], title: "复核渠道合计", status: "waiting", detail: "等待「按渠道汇总」完成" },
  ],
};
window.calls = [];
const props = (snapshot, set) => ({
  ...snapshot,
  onOpenSource(id) { window.calls.push(["open", id]); },
  onRemoveSource(id) {
    window.calls.push(["remove", id]);
    set({ ...snapshot, sources: snapshot.sources.filter(s => s.id !== id) });
  },
  onRetryStep(id) {
    window.calls.push(["retry", id]);
    set({ ...snapshot, steps: snapshot.steps.map(s => s.id === id ?
      { ...s, status: "retrying", attempt: 2, detail: "正在重试", evidence: [] } : s) });
  },
});
const root = document.querySelector("main");
if (location.search === "?react") {
  function Host() {
    const [snapshot, set] = useState(initial);
    window.addLong = () => set({ ...snapshot, steps: [
      ...snapshot.steps, { id: "4", dependsOn: ["1", "3"], title: long, owner: long, status: "running", group: long },
    ] });
    return <R.WorkDetails {...props(snapshot, set)} />;
  }
  createRoot(root).render(<Host />);
} else {
  createApp({
    setup() {
      const snapshot = ref(initial);
      window.addLong = () => snapshot.value.steps.push({
        id: "4", dependsOn: ["1", "3"], title: long, owner: long, status: "running", group: long,
      });
      return () => h(V.WorkDetails, props(snapshot.value, v => { snapshot.value = v; }));
    },
  }).mount(root);
}
