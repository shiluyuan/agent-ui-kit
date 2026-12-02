# React 与 Vue 共用的外观配置

在最外层的 `AgentUI` 传入 `appearance`，让 `AgentShell` 安排页面区域，让消息组件读取同一份排版设置。已有应用可以逐个添加这些组件。`preset` 和 `display` 继续控制工具、公开推理摘要、审批和产物的展示详略。切换外观时保留同一个会话、事件源及组件实例。

| appearance 字段 | 可选值 | 效果 |
| --- | --- | --- |
| layout | single（默认）、sidebar、workspace | 单栏、侧栏加对话、侧栏加对话和检查面板 |
| messages | default（默认）、bubble、document | 现有排版、按角色对齐的气泡、全宽文档流 |
| composer | inline（默认）、bottom、landing | 跟随内容、贴底、空会话居中并在开始会话后贴底 |
| surface | flat（默认）、glass | 面板和输入区使用普通表面或带模糊和描边的半透明表面 |

从 `@shiluyuan/agent-ui-kit/core` 导入 `Appearance` 类型与 `appearancePresets`。可用预设为 `chat`、`search`、`research`、`workbench`、`studio`。使用对象展开覆盖任意字段。嵌套的 AgentUI 只覆盖传入的外观字段。用 `tokens` 调整字体、主题色和布局尺寸。

```tsx
import type * as React from "react";
import { appearancePresets } from "@shiluyuan/agent-ui-kit/core";
import { AgentUI, AgentShell, Conversation, Composer } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";

type WorkspaceProps = Pick<React.ComponentProps<typeof Conversation>, "state" | "actions" | "capabilities"> & {
  sessions?: React.ReactNode;
  files?: React.ReactNode;
  modelPicker?: React.ReactNode;
  preview?: React.ComponentProps<typeof Conversation>["renderArtifactPreview"];
};

function Workspace({ state, actions, capabilities, sessions, files, modelPicker, preview }: WorkspaceProps) {
  const appearance = { ...appearancePresets.workbench, messages: "document" as const };
  return <AgentUI appearance={appearance} preset="detailed"
    tokens={{ sidebarWidth: 216, inspectorWidth: 280, contentMaxWidth: 600 }}>
    <AgentShell empty={state.entries.size === 0 && state.runs.size === 0}
      sidebar={sessions} sidebarLabel="会话" inspector={files} inspectorLabel="文件和任务"
      welcome={<h2>从哪里开始？</h2>} toolbar={modelPicker}
      composer={<Composer sessionId={state.sessionId} actions={actions} capabilities={capabilities} />}>
      <Conversation state={state} actions={actions} capabilities={capabilities}
        emptyContent={null} renderArtifactPreview={preview} />
    </AgentShell>
  </AgentUI>;
}
```

Vue 使用相同的配置对象。默认插槽放时间线，宿主可用 `useTimeline` 选择条目并绑定工具、审批、问答及产物卡。下面的 Timeline 是宿主已有的时间线。

```vue
<AgentUI :appearance="appearancePresets.search" preset="compact">
  <AgentShell :empty="state.entries.size === 0 && state.runs.size === 0" sidebar-label="会话">
    <template #sidebar><SessionList /></template>
    <template #welcome><h2>想查什么？</h2></template>
    <Timeline :state="state" />
    <template #toolbar><SourcePicker /></template>
    <template #composer><SearchInput /></template>
  </AgentShell>
</AgentUI>
```

两个框架的区域名称都是 `sidebar`、`inspector`、`welcome`、`toolbar`、`composer`。侧栏和检查面板有键盘可用的折叠开关。在窄容器中面板堆叠，仍能打开其中的任务和审批。只传需要的区域。欢迎区随 `empty` 显示，默认时间线仍可呈现连接状态和错误。React 的 `emptyContent={null}` 可去掉重复的空提示。React 使用 `Conversation.renderArtifactPreview(entry)`，Vue 使用 `ArtifactCard` 的 `#preview="{ entry }"`，在卡片模式下显示预览并保留内置打开操作。链接模式仅显示产物入口。自定义时间线可用两端的 `Message` 显示条目，并传入头像、操作或自己的正文。Vue 默认输出纯文本，可在默认插槽接入应用的 Markdown 组件。

## 按模板选择起点

| 目标界面 | 外观起点 | 接入方提供的内容 |
| --- | --- | --- |
| Morphic | search | 欢迎标题、分类建议、搜索模式 |
| Scira | research | 会话列表、模型与来源菜单 |
| Lobe UI | chat，messages 在 bubble 和 document 之间切换 | 头像、消息操作 |
| assistant-ui Minimal | search 或 chat | 欢迎建议、编辑、重新生成与分支回调 |
| Kokonut UI | chat 搭配 toolbar 和消息、产物插槽 | 搜索、加载和语音动画 |
| Solid Glass | workbench | 左侧会话、右侧文件树和后台任务 |
| Voice Studio Classic | studio，按需调整品牌色 | 音色画廊、音频播放器与波形预览 |

交互复测覆盖同一份事件在多套外观间切换、窄屏布局、折叠控件、输入草稿、工具结果、产物操作和待审批项。模板原版的字形、图标、动画及业务界面的像素对齐需在对应宿主中另行验收。

[模板原图及桌面、手机截图回归](template-visuals.md)

### Vue 消息正文

需要 GFM 表格、代码块、任务列表或删除线时，可以单独引入 Markdown 正文。组件读取当前累计的文本，逐步更新的回复和最终消息使用同一个入口。消息卡仍负责头像、引用、附件和操作区。

```vue
<script setup>
import { Message } from '@shiluyuan/agent-ui-kit/vue'
import { Markdown } from '@shiluyuan/agent-ui-kit/vue/markdown'
defineProps(['entry'])
</script>

<template>
  <Message :entry="entry">
    <Markdown :text="entry.text" />
  </Message>
</template>
```

原始 HTML 会被跳过，远程图片只显示替代文本。需要预览图片或音频时，宿主可通过附件与产物插槽解析资源。
