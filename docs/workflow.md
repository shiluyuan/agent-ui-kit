# 把 Kernel 工作流显示为计划卡

在宿主的投影事务中调用 `projectWorkflowSnapshot`。输入为已授权、已提交的 Kernel 工作流快照，输出为零条或一条 `activity.snapshot` 草稿。UI Kit 通过结构类型接受快照，无需安装 Kernel 客户端。React 和 Vue 消费同一份会话事件。

```ts
import { projectWorkflowSnapshot } from "@shiluyuan/agent-ui-kit/adapters/workflow";

const drafts = projectWorkflowSnapshot(next, {
  workflowId: binding.workflowId,
  version: binding.planVersion,
  runId: binding.publicRunId,
  activityId: binding.publicActivityId,
  title: next.status === "cancelling" ? "正在停止分析" : "分析报告",
  previous: lastPublishedSnapshot,
  label(id, status) {
    const name = publicNames.get(id) ?? "步骤";
    if (status === "unconfirmed") return name + "（等待核实）";
    if (status === "blocked") return name + "（前置步骤未完成）";
    return name;
  },
});
```

为每个会话内的工作流实例绑定专用的公开 Run 和活动 ID。宿主首先校验租户、会话和工作流访问权，再按该绑定读取上次已投影的快照。首次投影省略 `previous`。有草稿时，在同一事务内分配 UI 事件 ID、序号及时间，写入事件并更新已投影快照。空结果保留原记录。并发投影使用版本比较或行锁，避免两个写入者覆盖彼此。

- 允许跳过中间修订。更旧的修订、同版相同进度，以及与绑定 ID 或计划版本不匹配的工作流返回空数组。相同修订的进度冲突、步骤身份变化、已确认终态后的更新和非法快照抛出 `ProtocolError`。
- 默认只公开编号、状态与成功步骤数。原生工作流和步骤 ID、依赖列表、操作标识与结果引用留在宿主。自定义标题和标签需独立确认可公开。适配器检查投影字段，完整的依赖图和回执校验仍由 Kernel 负责。
- `cancelling` 映射为运行中，待收到回执后再显示最终状态。受阻步骤映射为跳过，未确认步骤映射为待定。工作流整体未确认时，计划显示中断。后续核实成功可以继续更新同一张卡。进度分子只计算成功步骤。
- 计划卡属于 Run，须在 `run.status` 关闭之前发布最后一版。适配器不生成 Run 终态。工作流在用户会话轮次结束后继续执行时，保持专用 Run 开放，或采用[后台任务](examples/background.jsonl)记录独立的生命周期。

## 带审批的计划

新版计划的 `planVersion` 为 2，`planHash` 绑定执行计划。原有的 `version` 仍表示宿主绑定的业务版本。使用 `label(id, status, approval)` 标注等待审批和拒绝。审批只在宿主依据最新已提交修订、操作 ID 和权限确认后生效。快照中跳过的分支不计入成功数。停止原因和原始操作 ID 由宿主留存。客户端不应根据卡片状态自行重试未确认步骤。

## 显示进度

React 的 `Conversation` 会自动显示活动。宿主自己组织时间线时，两种框架都可单独使用 `ActivityCard`。传入归约后的 `entry`，一张卡对应一个活动 ID。组件遵循 `AgentUI` 的 `display.activities`，也可用 `mode` 指定 `hidden`、`summary` 或 `detailed`。已知完成数和总数时显示计数与进度条。

```tsx
import { ActivityCard } from "@shiluyuan/agent-ui-kit/react";

if (entry.kind === "activity") return <ActivityCard entry={entry} />;
```

```vue
<script setup>
import { ActivityCard } from "@shiluyuan/agent-ui-kit/vue";
defineProps({ entry: Object });
</script>
<template>
  <ActivityCard v-if="entry.kind === 'activity'" :entry="entry" />
</template>
```

## 联合验收

在 UI Kit 源码目录运行 `node test/packed-pair.mjs /path/to/kit.tgz /path/to/extracted-kernel`。脚本将两个包安装到独立应用中。支持 `createWorkflow` 的 Kernel 包还会执行三个真实 worker，通过本地桥发送合成的工具结果和用量，模拟回执丢失。脚本核对对账后的依赖调度、重复事件去重、SQLite 重开后的回放、计费样例和两个框架的渲染。旧版 Kernel 包仅执行原有兼容性检查。
