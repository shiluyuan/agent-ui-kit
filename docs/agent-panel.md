# 将对话切换到侧栏或主区域

要先看可操作的页面，按[应用示例](starter.md)从当前源码启动，打开 [文档与右侧助手](http://127.0.0.1:4180/?mode=side)。源码中的 `examples/starter/workspace.jsx` 展示了引用选区、保留编辑状态和切换布局。本文示例面向已有 React 或 Vue 页面，使用宿主传入的会话状态和 Kit 的 `Composer`。

| 想做的界面 | 选择 |
| --- | --- |
| 在业务页右边常驻聊天，可折叠或调宽 | 使用下文的 `AgentPanel`，保留 `mode="side"`。不传布局切换回调时，标题栏隐藏切换按钮 |
| 浮在编辑器上方，不挤压正文 | 在同一组件打开下方的 `floating` 选项，宿主用 CSS 定位 |
| 从侧栏展开为全屏主对话 | 将 `mode` 切为 `main`，保留同一棵会话组件树。下面示例同时隐藏编辑区 |
| 会话列表、聊天、任务检查区三栏并排 | 使用 [AgentShell 工作台](integration.md#三栏工作台)。`AgentShell.sidebar` 通常放会话导航 |

## 先准备数据

按[首次接入](first-run.md)安装一个框架和 UI Kit。父组件通过 `useConversation` 订阅一次，或从自己的事件流归约出 `state`。把 `state`、可选的停止目标 `runId`、[操作回调与能力声明](integration.md#发送和取消)传给组件。未提供 `actions.send` 和 `capabilities.send` 时，输入框无法发送。只读场景可直接移除 `Composer`。

## React

保存为 `Assistant.tsx`。把已有编辑器放在 `<Assistant ...>...</Assistant>` 内。样式文件见下文。

```tsx
import { useState, type ReactNode } from "react";
import type { Actions, Capabilities, ConversationState } from "@shiluyuan/agent-ui-kit/core";
import { AgentUI, AgentPanel, Composer, Conversation, zhCN, type AgentPanelMode } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./assistant.css";

type Props = {
  children: ReactNode;
  state: ConversationState;
  actions?: Actions;
  capabilities?: Capabilities;
  runId?: string;
  floating?: boolean;
};

export function Assistant({ children, state, actions, capabilities, runId, floating }: Props) {
  const [mode, setMode] = useState<AgentPanelMode>("side");
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(400);
  return (
    <div className="editor-layout" data-floating={!!floating}>
      <div className="editor-content" hidden={mode === "main" && !collapsed}>{children}</div>
      <AgentUI className="editor-assistant" labels={zhCN} density="compact"
        preset={mode === "side" ? "compact" : "standard"}>
        <AgentPanel title="项目助手" mode={mode} onModeChange={setMode}
          collapsed={collapsed} onCollapsedChange={setCollapsed}
          sideWidth={width} onSideWidthChange={setWidth}
          labels={{ main: "切换到主对话", side: "移至侧栏", collapse: "收起", expand: "展开", resize: "侧栏宽度" }}>
          <Conversation state={state} actions={actions} capabilities={capabilities} pageSize={50} />
          <Composer sessionId={state.sessionId} runId={runId} actions={actions} capabilities={capabilities} />
        </AgentPanel>
      </AgentUI>
    </div>
  );
}
```

## Vue 3

保存为 `Assistant.vue`。与 React 一样把已有业务页放入默认插槽。Vue 通过 `useTimeline` 选择要绘制的事件。这里显式传入同一份 `preset`，避免在本组件的 `setup` 中读取尚未创建的子级 `AgentUI` 配置。审批和问答移到 `PendingList`，工具、公开摘要和产物仍随消息显示。更多类型可参考[事件目录](events.md)。

```vue
<script setup lang="ts">
import { computed, ref } from "vue";
import type { Actions, Capabilities, ConversationState } from "@shiluyuan/agent-ui-kit/core";
import {
  AgentUI, AgentPanel, Message, Composer, PendingList, ReasoningCard,
  ToolCallCard, ArtifactCard, useTimeline, type AgentPanelMode,
} from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";
import "./assistant.css";

const props = defineProps<{
  state: ConversationState; actions?: Actions; capabilities?: Capabilities;
  runId?: string; floating?: boolean;
}>();
const mode = ref<AgentPanelMode>("side");
const collapsed = ref(false);
const width = ref(400);
const preset = computed(() => mode.value === "side" ? "compact" : "standard");
const display = { approvals: "host", interactions: "host", processGroups: "separate",
  entries: ["message", "tool", "reasoning", "artifact"] } as const;
const view = useTimeline(() => props.state, () => ({ preset: preset.value, display }));
</script>

<template>
  <div class="editor-layout" :data-floating="!!floating">
    <div class="editor-content" :hidden="mode === 'main' && !collapsed"><slot /></div>
    <AgentUI class="editor-assistant" :preset="preset" :display="display" density="compact"
      :labels="{ send: '发送', stop: '停止', input: '消息', summary: '公开摘要', artifact: '打开产物' }">
      <AgentPanel title="项目助手" :mode="mode" @mode-change="mode = $event"
        :collapsed="collapsed" @collapsed-change="collapsed = $event"
        :side-width="width" @side-width-change="width = $event"
        :labels="{ main: '切换到主对话', side: '移至侧栏', collapse: '收起', expand: '展开', resize: '侧栏宽度' }">
        <div class="auk-conversation">
          <template v-for="row in view.rows" :key="row.key">
            <template v-if="row.kind === 'entry'">
              <Message v-if="row.entry.kind === 'message'" :entry="row.entry" />
              <ToolCallCard v-else-if="row.entry.kind === 'tool'" :entry="row.entry" />
              <ReasoningCard v-else-if="row.entry.kind === 'reasoning'" :entry="row.entry" />
              <ArtifactCard v-else-if="row.entry.kind === 'artifact'" :entry="row.entry"
                :session-id="state.sessionId" :open-artifact="capabilities?.openArtifact ? actions?.openArtifact : undefined" />
            </template>
          </template>
          <PendingList routed-only :state="state" :actions="actions" :capabilities="capabilities" />
        </div>
        <Composer :session-id="state.sessionId" :run-id="runId" :actions="actions" :capabilities="capabilities" />
      </AgentPanel>
    </AgentUI>
  </div>
</template>
```

## 常驻侧栏和浮层样式

两个框架共用 `assistant.css`。把样式放入普通 CSS 文件，并在 Kit 的样式之后引入。宿主页面已有固定高度时，将 `100dvh` 换成容器可用高度。编辑器放在 `AgentUI` 之外，避免主题影响原业务表单。

```css
.editor-layout {
  display: flex;
  block-size: 100dvh;
  min-inline-size: 0;
  container-type: inline-size;
}
.editor-layout > .editor-content { flex: 1 1 0; min-inline-size: 0; overflow: auto }
.editor-layout > .editor-content[hidden] { display: none }
.editor-layout > .editor-assistant { flex: 0 0 auto; max-inline-size: 100%; min-inline-size: 0 }
.editor-layout > .editor-content[hidden] + .editor-assistant { flex: 1 1 0 }
.editor-layout[data-floating="true"] > .editor-content:not([hidden]) + .editor-assistant {
  position: fixed;
  inset-inline-end: 12px;
  inset-block-start: 12px;
  max-inline-size: calc(100dvw - 24px);
  max-block-size: calc(100dvh - 24px);
  z-index: 10;
  box-shadow: 0 8px 32px #172b4824;
}
.editor-layout[data-floating="true"] .auk-agent-panel[data-mode="side"][data-collapsed="false"] {
  block-size: min(720px, calc(100dvh - 24px));
}
@container (max-width: 640px) {
  .editor-layout:not([data-floating="true"]):has(.auk-agent-panel[data-collapsed="false"]) > .editor-content {
    display: none;
  }
}
```

默认常驻侧栏。传入 `floating` 后，面板在侧栏模式悬浮，切换主对话后恢复占满宿主容器。浮层是非模态区域，仍允许访问原页面。若布局祖先使用 `transform` 或裁剪，把浮层挂到未裁剪的容器并保留同一订阅。窄屏下常驻面板展开时隐藏编辑器，收起即可回到文档。

## 选区和草稿

- 只在用户点击「引用选区」时读取当前选区，显示进入草稿的内容，等用户按发送再提交。宿主需要重新校验文档权限。带附件的系统优先传已授权的资源 ID。
- 当前源码的 `examples/starter/workspace.jsx` 使用受控输入框，追加引用后将焦点移回草稿末尾。`Composer.initialText` 只在新会话或新目标轮次初始化时读取。想给当前草稿追加引文时，复用 starter 的受控输入方式，不要靠修改组件 key 重置输入。
- 用 `onDraftChange` 保存草稿时按账号、会话和目标轮次隔离。断线时展示连接提示，撤权或退出账号时清空对应状态。

### React 自定义输入框

从 `@shiluyuan/agent-ui-kit/react` 引入 `useComposerDraft`。在每个会话或目标轮次单独调用，主区域与侧栏共用同一实例。将 `{...draft.textareaProps}` 传给表单里的 `textarea`，用 `draft.update(text)` 写入选区或推荐问题。内置 `Composer` 也使用此逻辑。

发送前调用 `const clearSentDraft = draft.captureClear()`。服务端明确受理后调用 `clearSentDraft()`。示例以服务端记入会话的用户消息为准。发出请求后发生过编辑，即使重新输入相同内容，回执也不会清空草稿。输入法组词期间同样保留当前输入。表单提交时检查 `draft.isComposing()` 和发送状态，避免按回车确认候选词时重复发送。请求未受理时保留草稿，回执不确定时先核对会话记录。

## 宿主控制

| 参数 | 行为 |
| --- | --- |
| `mode`、`onModeChange` | 必填的 `mode` 可取 `main` 或 `side`。提供回调后显示切换按钮。 |
| `collapsed`、`onCollapsedChange` | 默认展开。提供回调后可收起到标题条，收起时仅保留展开按钮。单独传 `collapsed=true` 可隐藏整个面板，恢复入口由宿主提供。 |
| `sideWidth`、`minSideWidth`、`maxSideWidth` | 默认分别为 400、280、800 个 CSS 像素。非正数和非有限值使用默认值。上限小于下限时使用下限作为固定宽度。 |
| `onSideWidthChange` | 仅在侧栏展开、宽度范围可调并传入回调时显示分隔条。支持拖动，聚焦后可用左右方向键每次移动 16 像素，Home 和 End 取最小和最大宽度。 |
| `title`、`labels` | 同页多个面板可用不同标题标识区域。省略标题且无按钮时不显示标题条。标签支持逐项覆盖。 |

所有操作只向宿主请求修改参数。按钮支持 Enter 和空格。点击切换布局时，原输入框与选区保持不变。收起后仍保留会话组件和已有订阅。请保持面板及其内容的组件类型、位置与 key 稳定，避免按模式创建两套会话。切换账号或撤销访问权限时，宿主仍需停止订阅并清理相应会话。隐藏只改变可见性。

在源码目录构建后，执行 `node --test test/agent-panel.test.mjs` 和 `node test/agent-panel-browser.mjs` 可复测两个框架。浏览器路径由 `CHROMIUM_PATH` 指定。
