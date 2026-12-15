# 将对话切换到侧栏或主区域

`AgentPanel` 在同一个位置保留时间线和输入框。切换到 `side` 时，它靠容器的行末排列，给编辑器等宿主内容留出空间。切换到 `main` 时，宿主可以隐藏编辑器，让对话占满容器。`AgentShell` 的 `sidebar` 插槽继续用于会话导航，需要时可以把整个 `AgentShell` 放进面板。

## React

```tsx
import { useState, type ComponentProps, type ReactNode } from "react";
import { AgentUI, AgentPanel, Composer, Conversation, type AgentPanelMode } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";

type Props = Pick<ComponentProps<typeof Conversation>, "state" | "actions" | "capabilities"> & {
  editor: ReactNode;
};

export function Workspace({ editor, state, actions, capabilities }: Props) {
  const [mode, setMode] = useState<AgentPanelMode>("side");
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(400);
  return (
    <AgentUI className="workspace">
      <div className="editor" hidden={mode === "main" && !collapsed}>{editor}</div>
      <AgentPanel title="项目助手" mode={mode} onModeChange={setMode}
        collapsed={collapsed} onCollapsedChange={setCollapsed}
        sideWidth={width} onSideWidthChange={setWidth}
        labels={{ main: "切换到主对话", side: "移至侧栏", collapse: "收起", expand: "展开", resize: "侧栏宽度" }}>
        <Conversation state={state} actions={actions} capabilities={capabilities} />
        <Composer sessionId={state.sessionId} actions={actions} capabilities={capabilities} />
      </AgentPanel>
    </AgentUI>
  );
}
```

## Vue

默认插槽接收宿主时间线和输入框。这里的 `Timeline` 是已有组件，可以用 `useTimeline` 和 `Message` 组装，在时间线根节点加上 `auk-conversation` 类，便于长记录独立滚动。

```vue
<script setup lang="ts">
import { ref } from "vue"
import { AgentUI, AgentPanel, Composer, type AgentPanelMode } from "@shiluyuan/agent-ui-kit/vue"
import type { ConversationState, Actions, Capabilities } from "@shiluyuan/agent-ui-kit/core"
import "@shiluyuan/agent-ui-kit/styles.css"
import Timeline from "./Timeline.vue"

defineProps<{ state: ConversationState, actions?: Actions, capabilities?: Capabilities }>()
const mode = ref<AgentPanelMode>("side")
const collapsed = ref(false)
const width = ref(400)
</script>

<template>
  <AgentUI class="workspace">
    <div class="editor" :hidden="mode === 'main' && !collapsed"><slot /></div>
    <AgentPanel title="项目助手" :mode="mode" @mode-change="mode = $event"
      :collapsed="collapsed" @collapsed-change="collapsed = $event"
      :side-width="width" @side-width-change="width = $event"
      :labels="{ main: '切换到主对话', side: '移至侧栏', collapse: '收起', expand: '展开', resize: '侧栏宽度' }">
      <Timeline :state="state" :actions="actions" :capabilities="capabilities" />
      <Composer :session-id="state.sessionId" :actions="actions" :capabilities="capabilities" />
    </AgentPanel>
  </AgentUI>
</template>
```

两个示例使用相同的宿主布局。编辑器与面板并排。小屏上展开面板会暂时隐藏编辑器，收起后可以继续编辑。可用空间小于侧栏宽度时，面板自动缩窄，宿主记录的偏好宽度保持不变。

```css
.workspace { display: flex; block-size: 100dvh; min-inline-size: 0 }
.workspace > .editor { flex: 1 1 0; min-inline-size: 0; overflow: auto }
@media (max-width: 640px) {
  .workspace:has(> .auk-agent-panel[data-collapsed="false"]) > .editor { display: none }
}
```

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
