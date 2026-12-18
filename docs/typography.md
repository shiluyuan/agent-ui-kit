# 按产品和伙伴设置排版

单 Agent 启动模板的顶栏提供 **Aa**。先选预设，再用方向键或滑块微调。正文、行高、段落间距、消息间距在第一层。展开「更多排版选项」可以调整代码、辅助文字、控件、标题和卡片。切换预设会清掉当前的单项微调。想保留多套方案时，切换前先导出 JSON。

## 默认值

字号、间距和内边距以 px 计，行高和标题为倍数。主对话、侧边栏、浮动助手分别记住上次的选择。模板会在小屏幕上为输入框保留至少 16px，正文仍按预设显示。

| 场景 | preset | 正文 | 行高 | 段距 | 消息间距 | 代码 | 辅助 | 控件 | 标题 | 内边距 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 主对话 | `chat` | 14 | 1.55 | 6 | 8 | 13 | 12 | 13 | 1.10 | 10 |
| 侧边栏 | `sidebar` | 13 | 1.50 | 5 | 6 | 12 | 12 | 13 | 1.10 | 8 |
| 编程 | `coding` | 13 | 1.45 | 4 | 6 | 13 | 12 | 13 | 1.10 | 8 |
| 数据分析 | `data` | 13 | 1.50 | 4 | 6 | 12 | 12 | 13 | 1.05 | 8 |
| 长文阅读 | `research` | 15 | 1.75 | 9 | 12 | 14 | 13 | 14 | 1.15 | 12 |
| 浮动助手 | `floating` | 13 | 1.50 | 4 | 6 | 12 | 11 | 12 | 1.05 | 7 |

## 在新产品中接入

两个框架都从 `@shiluyuan/agent-ui-kit/styles.css` 加载完整样式。静态产品可以直接写 `<AgentUI typography="sidebar">`。要调整单项，传入 `{ preset: "sidebar", lineHeight: 1.6, paragraphGap: 5 }`。同名 `tokens` 优先级更高，适合产品强制值。向用户开放的设置请避免再用固定 token 或 CSS 覆盖。未传 `typography` 的既有实例继续使用原有主题。`preset` 展示粒度和 `density` 控件密度可以独立设置。

### React

```tsx
import "@shiluyuan/agent-ui-kit/styles.css";
import { AgentUI, TypographyEditor, useTypography } from "@shiluyuan/agent-ui-kit/react";
import type { ReactNode } from "react";

export function Panel({ botId, children }: { botId: string, children: ReactNode }) {
  const base = useTypography("desk:default", "sidebar");
  const scope = "desk:bot:" + botId;
  const bot = useTypography(scope, base.value);
  return (
    <AgentUI typography={bot.value} density="compact">
      <details>
        <summary>阅读排版</summary>
        <TypographyEditor key={scope} preference={bot} resetLabel="恢复继承" />
      </details>
      {children}
    </AgentUI>
  );
}
```

### Vue 3

```vue
<script setup lang="ts">
import "@shiluyuan/agent-ui-kit/styles.css";
import { AgentUI, TypographyEditor, useTypography } from "@shiluyuan/agent-ui-kit/vue";
const props = defineProps<{ botId: string }>();
const base = useTypography("desk:default", "sidebar");
const bot = useTypography(() => "desk:bot:" + props.botId, () => base.value.value);
</script>

<template>
  <AgentUI :typography="bot.value" density="compact">
    <details>
      <summary>阅读排版</summary>
      <TypographyEditor :key="props.botId" :preference="bot" reset-label="恢复继承" />
    </details>
    <slot />
  </AgentUI>
</template>
```

全局设置页把 `base` 传给编辑器即可。伙伴未单独设置时跟随全局。首次微调后保存该伙伴的预设和覆盖值，调用 `set(null)` 即恢复继承。切换伙伴时仅给编辑器设置 `key`，让消息列表和输入框继续保留原有状态。

## 自定义渲染和存储

自绘界面只需要编辑器时可单独加载 `@shiluyuan/agent-ui-kit/typography.css`。从 `@shiluyuan/agent-ui-kit/core` 引入 `typographyVariables` 生成样式变量，挂在每位作者的消息根节点。正文使用 `font-size: var(--auk-text-body)` 和 `line-height: var(--auk-leading)`。段距用 `--auk-paragraph-gap`，消息间距用 `--auk-row-gap`。其余变量见[主题 API](theming.md)。在长对话中调整样式时，应保留当前可见段落，只有原先在底部时才继续跟随最新消息。模板已接入 `observeTypographyScroll(scrollElement)`，自绘界面可通过第二个参数 `{ blocks: ".reply p, .reply pre", following: () => isAtBottom }` 指定内容选择器和跟随状态。组件卸载时调用返回的清理函数。

`useTypography` 把偏好写入当前浏览器同源的 localStorage，订阅同页及其他标签页的变化。建议用产品名、非敏感的账号标识、布局或伙伴 ID 组成唯一 scope。存储不可写时仅在当前页面临时生效，编辑器会提示。不包含云端账号同步。服务端渲染时使用固定配置，挂载后再读取浏览器偏好。

跨设备迁移可用编辑器「导出」「导入」，也可调用 `exportTypography` 和 `importTypography`。版本 1 文件最多 4096 字节，只含版本、预设和可选数字字段，不含 scope、对话或凭据。无效导入保留原配置。

```json
{
  "version": 1,
  "typography": { "preset": "data", "lineHeight": 1.55, "fontSizeCode": 13 }
}
```

`typographyRanges` 按最小值、最大值、步长给出范围。`fontSizeBody` 和 `fontSizeControl` 为 12–18，`fontSizeCode` 为 11–18，`fontSizeCaption` 为 11–16，`paragraphGap` 为 2–16，`rowGap` 和 `cardPadding` 为 4–20，以上步长均为 1。`lineHeight` 为 1.35–2，`headingScale` 为 1–1.4，步长均为 0.05。`resolveTypography` 可校验并展开全部九项。

## 验证

运行 `npm test`。另在配置好 `CHROMIUM_PATH` 和 `KERNEL_DIR` 后运行 `node test/typography-browser.mjs`，同时验证 React 和 Vue 的预设、键盘微调、导入导出、无效文件、草稿、刷新和 320px 布局。
