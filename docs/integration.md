# 接入现有业务服务

[分组会话与可靠发送](conversation-workspace.md) · 将会话目录、按轮历史、待办和分享接到同一个控制器。

想先跑通网页，可直接启动[主对话和文档侧栏](starter.md)。以下示例面向已安装源码版 0.24.0-rc.3 的业务应用。宿主提供真实 API，前端通过公开的类型和组件接入。工作台、内嵌聊天和浮动侧栏可以复用同一套服务。

| 需求 | 入口 | 接入位置 |
| --- | --- | --- |
| 订阅、重放或自绘 | `@shiluyuan/agent-ui-kit/core` | Node 或浏览器，包含无框架状态层和可选的 HTTP 适配器 |
| 默认聊天时间线 | `@shiluyuan/agent-ui-kit/react` | `AgentUI`、`Conversation`、`Composer` 与各类卡片 |
| Vue 自排时间线 | `@shiluyuan/agent-ui-kit/vue` | `AgentUI`、`useTimeline`、`Message`、独立事件卡和 `Composer` |
| 页面布局 | 两个框架都提供 `AgentShell` 和 `AgentPanel` | 前者组织工作台，后者在主区域和侧栏之间切换 |
| 从 Kernel 或 AG-UI 接收事件 | `/adapters/kernel` 或 `/adapters/ag-ui` | 服务端投影为待发布的 UI 事件，再分配会话序号并持久化 |
| 使用默认主题 | `@shiluyuan/agent-ui-kit/styles.css` | 两个框架均在应用入口引入一次 |

## 约定事件源

1. 服务端先鉴权，返回账号可访问的会话、操作权限和历史起点。浏览器只传会话、用户输入和明确的操作选择，模型、工作区和工具权限由服务端决定。
2. 复制[首次接入的 sessionSource](first-run.md#换成业务系统的实时会话)到 `session-source.ts`。宿主实现会话下的快照、增量页和 SSE。每个活跃的账号和会话共用一个订阅，把同一个状态交给时间线和待办区。不要在每次重绘时新建事件源。
3. 运行时通过[适配器](adapters.md)将授权事实投影为草稿。按执行身份和来源序号去重，事务中分配 `id`、`sequence` 和 `createdAt` 并持久化，再发布与确认。工具结果须按权限裁剪，推理只接收明确公开的摘要。UI 的隐藏选项只影响显示。
4. 更换账号时销毁旧视图、清空缓存和草稿，创建新事件源。相同会话 ID 也要区分账号。订阅结束不表示任务已取消。

## 发送和取消

以下是**业务 API 示例**，与 starter 单用户的 `POST /run` 和 `POST /reset` 不同。将代码保存为 `actions.ts`，按实际路径和认证方案修改。每个请求都应核对当前账号、会话权限、操作目标和幂等键。使用 Cookie 时同时落实应用原有的 CSRF 防护。

```ts
import type { Actions } from "@shiluyuan/agent-ui-kit/core";

async function post(action: string, input: { sessionId: string; clientRequestId: string }) {
  const url = "/api/sessions/" + encodeURIComponent(input.sessionId) + "/" + action;
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error("操作未被接受，请检查权限和会话状态");
}

export const actions: Actions = {
  send: request => post("messages", request),
  cancel: request => post("cancel", request),
  answer: request => post("answers", request),
  resolveApproval: request => post("approvals", request),
};
```

`actions` 提供可调用的操作，`capabilities` 来自本次登录的服务端授权，缺少任一项都会影响按钮。只有文本发送权限时传 `{ send: true }` 即可。HTTP 2xx 表示宿主已受理，界面上的消息、审批结果、执行终态以事件为准。超时可能发生在服务端提交之后，重试相同操作应沿用原请求 ID。

## 三栏工作台

例如搭建类似 Ark 的会话页，左侧传入已授权的会话导航，中央承载当前对话，右侧列出执行树和待办。下面两个示例的 `source` 来自上方 `sessionSource(sessionId)`，`sessions` 或 `#sessions` 是宿主已有的会话列表。`runId` 只在可取消且目标明确时传入，群聊中由用户指定要停止的执行。

### React

```tsx
import type { ReactNode } from "react";
import {
  appearancePresets, type Actions, type Capabilities,
  type EventSourceAdapter, type PresentationPreset,
} from "@shiluyuan/agent-ui-kit/core";
import {
  AgentUI, AgentShell, Conversation, Composer,
  PendingList, RunTree, useConversation, zhCN,
} from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";

type Props = {
  sessionId: string; source: EventSourceAdapter; sessions: ReactNode;
  actions: Actions; capabilities: Capabilities; runId?: string;
  preset?: PresentationPreset;
};

export function Workbench({ sessionId, source, sessions, actions, capabilities, runId, preset }: Props) {
  const { state, connection } = useConversation({ sessionId, source });
  const controls = { actions, capabilities: connection === "connected" ? capabilities : {} };
  return (
    <AgentUI theme="auto" density="compact" labels={zhCN}
      preset={preset ?? "standard"} appearance={appearancePresets.workbench}
      tokens={{ fontSizeBody: 14, borderRadius: 4, sidebarWidth: 216, inspectorWidth: 280 }}
      display={{ approvals: "host", interactions: "host" }}>
      <AgentShell sidebar={sessions} sidebarLabel="会话" inspectorLabel="执行和待办"
        inspector={<><RunTree state={state} /><PendingList routedOnly state={state} {...controls} /></>}
        composer={<Composer sessionId={sessionId} runId={runId} {...controls} />}>
        <Conversation state={state} connection={connection} pageSize={50} {...controls} />
      </AgentShell>
    </AgentUI>
  );
}
```

### Vue 3

这里给出消息、工具和公开摘要三种行的完整布局，审批与问答交给右侧待办。接入产物时参照[助手侧栏的 ArtifactCard](agent-panel.md#vue-3)。错误代码和连接状态提示由宿主按产品语言显示。

```vue
<script setup lang="ts">
import { computed } from "vue";
import {
  appearancePresets, type Actions, type Capabilities,
  type EventSourceAdapter, type PresentationPreset,
} from "@shiluyuan/agent-ui-kit/core";
import {
  AgentUI, AgentShell, Message, Composer, PendingList, RunTree,
  ToolCallCard, ReasoningCard, useConversation, useTimeline,
} from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";

const props = defineProps<{
  sessionId: string; source: EventSourceAdapter; actions: Actions;
  capabilities: Capabilities; runId?: string; preset?: PresentationPreset;
}>();
const live = useConversation({ sessionId: () => props.sessionId, source: () => props.source });
const allowed = computed(() => live.value.connection === "connected" ? props.capabilities : {});
const preset = computed(() => props.preset ?? "standard");
const display = { approvals: "host", interactions: "host", processGroups: "separate",
  entries: ["message", "tool", "reasoning"] } as const;
const view = useTimeline(() => live.value.state, () => ({ preset: preset.value, display }));
</script>

<template>
  <AgentUI :appearance="appearancePresets.workbench" :preset="preset" :display="display"
    density="compact" :labels="{ send: '发送', input: '消息', stop: '停止', summary: '公开摘要' }">
    <AgentShell sidebar-label="会话" inspector-label="执行和待办">
      <template #sidebar><slot name="sessions" /></template>
      <template #inspector>
        <RunTree :state="live.state" />
        <PendingList routed-only :state="live.state" :actions="actions" :capabilities="allowed" />
      </template>
      <p v-if="live.connection !== 'connected'" role="status">{{ live.connection }}</p>
      <template v-for="row in view.rows" :key="row.key">
        <template v-if="row.kind === 'entry'">
          <Message v-if="row.entry.kind === 'message'" :entry="row.entry" />
          <ToolCallCard v-else-if="row.entry.kind === 'tool'" :entry="row.entry" />
          <ReasoningCard v-else-if="row.entry.kind === 'reasoning'" :entry="row.entry" />
        </template>
      </template>
      <template #composer>
        <Composer :session-id="sessionId" :run-id="runId" :actions="actions" :capabilities="allowed" />
      </template>
    </AgentShell>
  </AgentUI>
</template>
```

侧栏嵌入时可保留 `useConversation` 和 `actions`，将同一份 `state` 交给[助手侧栏](agent-panel.md)的 `Assistant`，在父页面保留连接状态提示。切换展示档位只需更新 `preset`，无需重新订阅或启动新执行。

| 用户选择 | 传给组件的值 | 何时使用 |
| --- | --- | --- |
| 极简 | `compact` | 侧栏、小屏，隐藏工具和摘要，保留已路由的待办入口 |
| 标准 | `standard` | 默认对话，工具和公开摘要按需展开 |
| 详细 | `detailed` | 工作台排查任务，展开工具和公开摘要 |
| 专业 | `professional` | 复盘调用顺序，工具和公开摘要增加首次记录的 UTC 毫秒时间 |

`density` 单独控制间距。显式设置 `display.tools` 会覆盖预设。Vue 只显示模板有对应组件的行。自绘进度条可以使用 [processVisibility](presentation.md#自定义对话界面)。专业档及此函数请用当前源码打出的包。

## 回调契约

| 回调 | 请求要点 | 成功如何确认 |
| --- | --- | --- |
| `send` | sessionId、text、可选 attachments、clientRequestId | 收到用户消息和执行事件 |
| `steer` | sessionId、runId、expectedTurnId、text、clientRequestId | 运行时确认或拒绝追加输入 |
| `cancel` | sessionId、runId、clientRequestId | 对应执行进入终态后移除输入框的 runId |
| `answer` | sessionId、runId、requestId、answers、clientRequestId | interaction.answered |
| `resolveApproval` | sessionId、runId、requestId、optionId、clientRequestId | approval.resolved |
| `openTask` | sessionId、taskId | 宿主授权后打开对应任务 |
| `openArtifact` | sessionId、artifactId、version | 宿主授权后打开指定版本的预览或下载 |
| `pickAttachments` | sessionId | 返回含 resourceId、label 和可选 mediaType 的引用 |

跨运行审批或问答允许 `runId: null`，请求和最终回执需原样保留 `continuation`。不能用普通聊天消息确认审批。详见[回执超时与重试](presentation.md#回执超时与手动重试)。

## 联调检查

- 输入框不能发送时同时核对订阅连接、`capabilities.send` 和 `actions.send`。只显示聊天时，请把审批和提问保留在原时间线内，或提供可达的待办区。
- 断开 SSE 后恢复，确认序号连续、已完成回复只出现一次。切换会话和账号，核对旧回复、附件和待办不会串入新视图。
- 在主对话和侧栏之间切换时保留未发送草稿，狭窄视口下仍能访问待办、停止和文件详情。
- 生产接口按当前账号和资源鉴权，原始日志和模型密钥留在服务端。组件只展示授权后的内容，打开文件仍需按资源版本校验权限。
