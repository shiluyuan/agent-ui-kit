# 统一活动流

`WorkActivity` 是 UI Kit 对执行过程的公共视图。它接收 Kernel、AG-UI、Ark、Loom、MRI 或其他适配器已经授权并归一化的事件，不读取厂商原始包，也不让产品组件判断 Codex、Claude、DSH 等运行时名称。

## 两层 API

框架无关的核心层从回放状态选择活动

```ts
import { workActivitiesForRun } from "@shiluyuan/agent-ui-kit/core";

const activities = workActivitiesForRun(state, runId, {
  includeCommentary: false,
  includeReasoning: false,
  includeOutput: false,
});
```

React 页面使用通用展示组件

```tsx
import { ActivityStream } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";

<ActivityStream
  items={activities}
  searchable
  groupThreshold={3}
  onFile={(path) => openFile(path)}
/>
```

应用如果没有 `AgentUI` 外层，需要提供主题变量容器

```tsx
<div className="auk" data-root="" data-theme="light" data-density="compact">
  <ActivityStream items={activities} />
</div>
```

## 实时事件投影

本节适用于 UI Kit 0.25.0-rc.2 源码候选版。服务端先校验权限，并把 Kernel 事实通过 `projectKernelEvent` 转成公共事件，写入会话日志后赋予唯一 ID、时间和递增序号。实时流客户端只接收已经授权的 `AgentEvent`。切换会话或权限时清空旧的投影视图。

```ts
import {
  mergeWorkActivities, projectNativeActivity, workActivitiesForRun,
  type AgentEvent, type ConversationState,
} from "@shiluyuan/agent-ui-kit/core";

function subscribeRun(state: ConversationState, runId: string) {
  const options = { includeReasoning: false, includeOutput: false };
  let rows = workActivitiesForRun(state, runId, options);
  return (event: AgentEvent) => {
    if (event.sessionId !== state.sessionId || event.runId !== runId ||
        event.sequence <= state.sequence) return rows;
    const update = projectNativeActivity(event, options);
    if (update) rows = mergeWorkActivities([...rows, update]);
    return rows;
  };
}
```

实时视图保留同一操作首次出现的位置。活动快照提供 `revision`，增量需要对应的 `baseRevision`。只有变化的字段才覆盖之前的值，步骤标题、计划和计数都会保留。孤立增量无法生成可信的完整操作，合并时会等待宿主提供完整快照。使用 `applyEvents` 维护权威会话，遇到 `ResyncRequired` 时重取快照并重建视图。回放后不要再次投递已包含在快照内的事件。

- 同一轮里的审批按 `requestId` 更新，关联的 `callId` 用于追溯工具，审批和命令各自保留一行。
- `terminal.output` 的增量追加到同一个终端，完整快照替换文本。带 `callId` 的输出只能补充命令证据，成功、失败、拒绝及取消由工具的完成事件决定。
- `includeOutput` 默认关闭，工具结果和终端尾部文本均不进入摘要或搜索，终端可显示行数、字节数和截断标记。调用参数、错误消息、进度等独立字段仍须由宿主先做权限过滤和脱敏。权限变化后应从已过滤的状态重新构建活动列表。

## 展示约定

- `commandExecution`、Shell 和终端调用归一化为 `command`。
- 文件编辑、补丁和写入归一化为 `file`。
- 测试、检查、构建和 lint 归一化为 `test`。
- 计划、审批、交互、差异和委派保留独立语义，不参与普通工具折叠。
- 连续成功的工具调用才会折叠成一组。失败、拒绝、审批、计划、差异和正在运行的操作保持可见。

## 设计边界

Kernel 负责产生稳定的公共事件和重放状态。UI Kit 负责状态选择、折叠、搜索和展示。Ark、Loom、MRI 等产品只负责把业务权限、文件打开动作和产品布局接到通用组件上。
