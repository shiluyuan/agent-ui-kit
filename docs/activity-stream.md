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


实时订阅拿到 Kernel 的单帧事件时，使用 `projectNativeActivity` 生成同一份 `WorkActivity`，再和回放得到的活动合并。它按 `callId`、`activityId`、`changeId` 或 `terminalId` 生成稳定身份，保留 `eventType`、`createdAt`、`sequence` 和 `callId`，这样产品可以把工具生命周期、终端输出和差异放进同一条时间线。对同一 callId 的 started、terminal.output、completed 会合并生命周期字段，最终状态不会抹掉终端证据。命令参数只投影字段白名单摘要，终端内容保持有界。

```ts
import { projectNativeActivity } from "@shiluyuan/agent-ui-kit/core";

const item = projectNativeActivity(kernelEvent, {
  includeReasoning: detailLevel === "professional",
  includeOutput: detailLevel === "professional",
});
if (item) timeline.upsert(item);
```

`projectNativeActivity` 只接受已通过 Kernel Host 授权的公共事件。输出和公开摘要默认关闭，产品开启前仍需遵守宿主的脱敏、权限和长度限制。它不会把私有推理、供应商原始包或未授权参数传给组件。
## 展示约定

- `commandExecution`、Shell 和终端调用归一化为 `command`。
- 文件编辑、补丁和写入归一化为 `file`。
- 测试、检查、构建和 lint 归一化为 `test`。
- 计划、审批、交互、差异和委派保留独立语义，不参与普通工具折叠。
- 连续成功的工具调用才会折叠成一组。失败、拒绝、审批、计划、差异和正在运行的操作保持可见。
- `includeOutput` 默认关闭。开启前必须确认宿主已经做过权限过滤和长度限制。
- `terminal.output` 的 delta 保持 `unknown`，snapshot 代表宿主已经收到该次命令的完整输出，可以显示为已完成。

## 设计边界

Kernel 负责产生稳定的公共事件和重放状态。UI Kit 负责状态选择、折叠、搜索和展示。Ark、Loom、MRI 等产品只负责把业务权限、文件打开动作和产品布局接到通用组件上。
