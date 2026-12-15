# 多个 Agent 的实时状态

聊天标题可以显示一个 Bot 在当前会话中的状态，成员列表可以同时汇总它在多个会话中的活动。两个选择器都读取宿主提供的当前快照。它们不订阅事件、启动定时器或读取消息正文。

## 查询一个 Bot 或整个列表

```ts
import {
  indexAgentPresence, selectAgentPresence, type AgentPresenceSnapshot,
} from "@shiluyuan/agent-ui-kit/core";

const snapshot: AgentPresenceSnapshot = {
  pending: [{ botId: "editor", conversationId: "notes" }],
  streaming: [{ botId: "editor", conversationId: "design" }],
  jobs: [
    { botId: "editor", conversationId: "notes", status: "succeeded" },
    { botId: "reviewer", conversationId: "design", status: "waiting_approval" },
  ],
};

const here = selectAgentPresence({
  ...snapshot, botId: "editor", conversationId: "notes",
});
const roster = indexAgentPresence(snapshot);

here.status;                     // "thinking"
roster.get("editor")?.status;    // "speaking"
roster.get("editor")?.thinking;  // true
roster.get("reviewer")?.status;  // "waiting_approval"
```

- `pending` 表示正在准备回复，`streaming` 表示正在输出。开始输出时，宿主将对应回复移出 `pending`，加入 `streaming`。结束时只移除那条回复。并行回复需要由宿主按各自的请求或运行 ID 区分。
- `jobs` 的每一行代表一个任务的最新状态。可使用 UI 契约中的运行状态或任务状态。同一任务只传一行，避免重复计数。若同时保留历史任务，传入 `includeTerminal: false` 可忽略已有的成功和失败结果。默认值为 `true`，结果的展示时长由宿主决定。
- 指定 `conversationId` 时，三个数组都会按该 ID 筛选。省略或传入 `null` 时汇总所有会话。没有 Bot ID 的行会被跳过，单独查询未指定或没有活动记录的 Bot 会得到 `idle`。
- `indexAgentPresence` 一次遍历输入，按 Bot ID 返回只读 Map。它只包含出现过的 Bot，可用 `roster.get(id)?.status ?? "idle"` 补齐成员名单。建议针对每份新快照生成一次索引，供多个成员共用。

## 并发与优先级

返回值的 `status` 用于只展示一种状态的位置。下表从高到低排列。各布尔字段独立保留，例如同一个 Bot 可以同时有 `speaking`、`working` 和 `completed`，此时主状态是 `speaking`。数组顺序不会影响主状态。

| 主状态 | 触发条件 | 对应字段 |
| --- | --- | --- |
| `waiting_approval` | 有任务在等审批 | `waitingApproval` |
| `waiting_input` | 有任务在等输入 | `waitingInput` |
| `speaking` | 有回复正在输出 | `speaking` |
| `thinking` | 有回复正在准备 | `thinking` |
| `working` | 有任务在排队、运行、等待子任务或取消中 | `working` |
| `failed` | 有任务明确失败 | `failed` |
| `completed` | 有任务明确成功 | `completed` |
| `idle` | 以上均未发生 | 以上字段均为 `false` |

等待输入和等待审批都会将 `waiting` 和 `working` 设为 `true`。`activeCount` 统计活动任务，包含各类等待和取消中的任务，不含聊天回复。已取消、已暂停、已中断和结果未明确的 `ended` 都不会单独触发成功或失败。

## React 与 Vue

两个入口都导出 `AgentPresence`。传入选择器返回的 `presence`，通过 `labels` 按状态覆盖英文默认文本。状态文本会被转义，样式沿用 `AgentUI` 的主题。为当前焦点设置 `announce` 会启用 `role="status"`。成员列表默认关闭播报，以免多个 Bot 同时发声。

```tsx
import { AgentPresence } from "@shiluyuan/agent-ui-kit/react";

<AgentPresence presence={here} labels={{ thinking: "思考中" }} announce />
```

```vue
<script setup lang="ts">
import { AgentPresence } from "@shiluyuan/agent-ui-kit/vue";
import type { AgentPresence as Presence } from "@shiluyuan/agent-ui-kit/core";
defineProps<{ here: Presence }>();
</script>

<template>
  <AgentPresence :presence="here" :labels="{ thinking: '思考中' }" announce />
</template>
```

宿主若有自己的头像和动效，可以直接消费选择器的状态和布尔字段。内置组件只渲染带有 `data-status` 的文本。
