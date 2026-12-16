# 任务来源与执行步骤

用户打开一项后台任务时，往往想核对「依据了哪版资料」或「现在在等谁」。`WorkDetails` 将来源和执行步骤分别折叠，显示并行分组、执行伙伴、耗时和重试次数。展开一条记录才把摘录或工具证据加入页面。

## React

```tsx
import { WorkDetails, type WorkDetailsProps } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/work-details.css";

const view: WorkDetailsProps = {
  sources: [
    { id: "doc:v2", label: "渠道约定 v2", text: "保留未分配的订单" },
    { id: "rule", label: "项目约定", text: "每周一复核", canOpen: false },
  ],
  steps: [
    { id: "A", title: "读取明细", owner: "小满", group: "并行核对",
      status: "succeeded", durationMs: 461, detail: "读取 128 行" },
    { id: "B", title: "检查缺项", owner: "小川", group: "并行核对",
      status: "failed", attempt: 2, evidence: [{ label: "未分配", text: "12 行" }] },
    { id: "C", title: "汇总结果", status: "waiting", detail: "等小川确认渠道分类" },
  ],
};

export function Job({ jobId, open }: { jobId: string; open: (id: string) => void }) {
  return <WorkDetails key={jobId} {...view} onOpenSource={open} />;
}
```

## Vue 3

同一份 `view` 可从宿主提供给 Vue。两种框架都接受从 `/core` 导出的 `WorkDetailsProps`。若页面已引入完整的 `@shiluyuan/agent-ui-kit/styles.css`，可省去单独的样式导入。

```vue
<script setup lang="ts">
import { WorkDetails, type WorkDetailsProps } from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/work-details.css";
defineProps<{ jobId: string; view: WorkDetailsProps; open: (id: string) => void }>();
</script>
<template>
  <WorkDetails :key="jobId" v-bind="view" @open-source="open" />
</template>
```

## 行为和边界

| 参数 | 行为 |
| --- | --- |
| sources、steps | 两者可独立使用。空列表隐藏，各列表的 id 应稳定且唯一。用任务 ID 作为组件 key，切换任务时重置展开状态。 |
| sourcesOpen、stepsOpen | 首次挂载时分别默认折叠和展开。用户选择在同一任务内随状态更新保留。 |
| sourceTitle、stepTitle、lang | 可改标题。默认中文，可传 en 使用英文。 |
| onOpenSource、onRemoveSource | 回调参数是来源 ID。只有显式提供对应回调并且该行 canOpen 或 canRemove 未设为 false 时才显示按钮。 |
| onRetryStep | 仅在步骤失败、宿主提供回调且 canRetry 未设为 false 时显示。传给宿主步骤 ID。 |
| durationMs、attempt | 仅显示有效的非负耗时，执行次数从第二次开始显示。并行步骤的时间不会相加。 |
| group | 相邻同名步骤放在一起。组内数字表示成功数和总数，失败、等待、取消等状态单独标明。 |
| status | queued、running、waiting、paused、retrying、succeeded、failed、cancelled。状态以宿主最新快照为准。 |

组件只发出操作请求。宿主按当前用户、任务和修订号校验权限，处理重复点击，再用已确认结果更新列表。移除待执行任务的来源时，宿主还须重建本次输入。已执行记录可省略移除回调以保留历史依据。

所有说明和证据按纯文本展示。宿主只传已授权公开的摘录、执行摘要和工具证据。不要传凭据、内部推理或未过滤的工具日志。折叠只控制渲染，无法替代服务端的数据筛选。

样式沿用 AgentUI 的字体、主题色和间距。单独嵌入时继承页面文字颜色和 color-scheme。展开和操作均可通过 Tab、Enter、空格键完成。

## 从聊天定位步骤

从 `@shiluyuan/agent-ui-kit/core` 调用 `workProgressView(steps, lang)`，可得到完成数、失败数、总数和最多三行公开状态。先选失败项和执行中的步骤，再按原顺序展示。所有步骤完成时只保留最后一项。投影不复制详情与证据。宿主应只传公开名称，不要把工具参数写入标题。

用户点击某行后，以任务、修订和步骤为键挂载 `WorkDetails`，将该行的 id 传给 `initialStepId`。React 和 Vue 都会展开对应分区和该步骤的证据，来源即便重名也不会被自动展开。后续状态更新不会夺回焦点，宿主可在首次打开侧栏时滚动到 `li[data-selected="true"]`。

## 多人分工的依赖图

每个步骤传入 `dependsOn` 数组，起点使用空数组。设置 `showDependencies: true` 后，React 和 Vue 的步骤区域可在「依赖图」与「步骤列表」之间切换。默认使用列表。图中同层步骤可以并行，连线按宿主声明的前置步骤生成。选择节点可查看前置步骤、状态、证据和已授权的操作。更新快照时保留仍然存在的选择。

图按所有前置步骤已就绪的顺序分层，相邻层间绘制连线。跨越中间层的依赖显示为「跨层依赖」和数量。选中该节点后，较早的前置节点会用虚线框标出。节点的无障碍名称和下方说明始终列出全部前置步骤。

最多 48 个节点，每层最多 4 个，每个节点最多 4 个前置步骤。遇到未知引用、缺失字段、重复依赖、循环或超限时保留原列表。组件不会根据到达时间推测依赖关系。
