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

## 展示约定

- `commandExecution`、Shell 和终端调用归一化为 `command`。
- 文件编辑、补丁和写入归一化为 `file`。
- 测试、检查、构建和 lint 归一化为 `test`。
- 计划、审批、交互、差异和委派保留独立语义，不参与普通工具折叠。
- 连续成功的工具调用才会折叠成一组。失败、拒绝、审批、计划、差异和正在运行的操作保持可见。
- `includeOutput` 默认关闭。开启前必须确认宿主已经做过权限过滤和长度限制。
- `terminal.output` 只是输出增量，没有独立完成事实，因此显示为 `unknown`。只有工具或运行完成事件才能把操作标记为成功。

## 设计边界

Kernel 负责产生稳定的公共事件和重放状态。UI Kit 负责状态选择、折叠、搜索和展示。Ark、Loom、MRI 等产品只负责把业务权限、文件打开动作和产品布局接到通用组件上。
