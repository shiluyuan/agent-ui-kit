# 主题与展示 API

[按产品和伙伴设置排版](typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

接入目标是让产品只在根实例映射一次设计变量，每个页面再选择事件显示方式。外观在实例根下生效，允许同页嵌入两个不同品牌、不同密度的对话视图。下文给出目标 API、参数和默认值。

```tsx
<AgentUI
  theme="light"
  density="compact"
  tokens={{
    fontFamily: "var(--app-font)",
    fontSizeBody: "var(--app-text-base)",
    fontSizeCaption: "var(--app-text-small)",
    accentColor: "var(--app-primary)",
    borderRadius: "var(--app-radius)",
  }}
  display={{ tools: "summary", reasoning: "hidden", approvals: "inline" }}
>
  <Conversation state={state} actions={actions} />
</AgentUI>
```

## 三种接入深度

1. **直接用默认主题。** `theme="light" | "dark" | "auto"`。auto 跟随系统；宿主有自己的主题状态时传入明确值。
2. **接入品牌主题。** 传入类型化 `tokens` 或在实例根 className 设置公开的 `--auk-*` 变量；值可引用宿主变量。`density="compact" | "comfortable"` 控制间距和控件尺寸。
3. **替换组件。** `renderToolOutput`、`renderEntry` 和命名组件插槽复用状态、操作与键盘语义。需要完全自绘时使用无 DOM 的状态层。返回 undefined 使用默认条目，返回 null 隐藏此条目；宿主同时负责可操作内容的替代入口。

## 公开 token

| React / Vue 参数 | CSS 变量 | 默认 light / compact 或说明 |
| --- | --- | --- |
| `fontFamily / fontFamilyMono` | `--auk-font / --auk-mono` | `system-ui, sans-serif` / `ui-monospace, monospace` |
| `fontSizeBody / fontSizeControl / fontSizeCaption / fontSizeCode` | `--auk-text-body / --auk-text-control / --auk-text-caption / --auk-text-code` | 14px / 13px / 12px / 13px |
| `paragraphGap` | `--auk-paragraph-gap` | 未选择排版预设时跟随 `--auk-space`，选择预设时独立控制段距 |
| `lineHeight / headingScale` | `--auk-leading / --auk-heading-scale` | 1.6 / 1.15；标题按比例放大，代码和表格也要服从对应字号 |
| `textColor / mutedColor` | `--auk-fg / --auk-muted` | #20242b / #565f6b |
| `backgroundColor / surfaceColor` | `--auk-bg / --auk-surface` | #ffffff / #f4f5f7 |
| `accentColor / onAccentColor / focusColor` | `--auk-accent / --auk-on-accent / --auk-focus` | #245fc2 / #ffffff / #245fc2 |
| `borderColor / inputBorderColor` | `--auk-border / --auk-input-border` | #dadde3 / #7c8490 |
| `successColor / warningColor / dangerColor` | `--auk-success / --auk-warning / --auk-danger` | #226734 / #835100 / #ac2533 |
| `borderRadius / cardRadius` | `--auk-radius / --auk-card-radius` | 4px / 6px |
| `spaceUnit / rowGap / cardPadding` | `--auk-space / --auk-row-gap / --auk-card-padding` | 4px / 8px / 12px；comfortable 增大行距与内边距 |
| `controlHeight / contentMaxWidth` | `--auk-control-height / --auk-content-max-width` | 32px / 52rem；触控模式扩大命中区域 |
| `sidebarWidth / inspectorWidth / shellMinHeight` | `--auk-sidebar-width / --auk-inspector-width / --auk-shell-min-height` | 14rem / 18rem / min(70svh, 42rem) |
| `glassBlur / panelShadow` | `--auk-glass-blur / --auk-panel-shadow` | 14px / 玻璃表面的 CSS 阴影 |
| `userBubbleColor / assistantBubbleColor` | `--auk-user-bubble / --auk-assistant-bubble` | 气泡背景，默认采用 surfaceColor |

页面栏数、消息排版、输入框位置和自定义区域见[外观配置](appearance.md)。

主题、密度提供默认值；实例上的 CSS 变量覆盖默认，显式 tokens 优先；页面可通过更近的主题实例覆盖指定字段。未显式指定的 token 继承最近实例的有效主题，显式切换明暗时重新计算语义色。类型校验拒绝未知 token 名称；长度使用带单位的 CSS 值，比例使用正数或对应 CSS 变量。提供稳定的样式入口，不修改 html/body、全局按钮、宿主滚动条或全局字体。主题变化只影响样式，不重新创建事件订阅或清除输入草稿。

## 按视图选用事件呈现

| display 参数 | 取值 | 默认 |
| --- | --- | --- |
| `tools` | hidden / summary / detailed | summary |
| `reasoning` | hidden / collapsed / expanded | collapsed |
| `processTime` | hidden / shown | 专业档显示，其他档隐藏 |
| `interactions, approvals` | inline / host | inline |
| `activities, tasks, subagents` | hidden / summary / detailed | summary |
| `artifacts` | hidden / link / card | card |
| `usage` | hidden / summary / detailed | hidden |

`host` 表示请求交给宿主统一处理面板。接入者必须提供 pending 列表与可操作入口，或在确实只读的视图提供清晰状态。主题和显示策略可分别覆盖。显示策略只影响 selector 和 renderer；同一份已授权状态在摘要和详细视图间切换时不重新向 Agent 提交请求。

**界面验证。** 在 1280×800 的紧凑布局同时显示正文、工具摘要和输入框，检查 320px 窄屏和 200% 缩放。长路径与 JSON 仅在局部换行/滚动。暗色单独配置前景、背景与焦点。状态配文字和图形以兼顾色觉差异，键盘可遍历审批选项，展开/收起后保留焦点。减少动画偏好只改变过渡效果。

预设、混合覆盖、过程分组与操作收件箱的用法见[按应用选择事件视图](presentation.md)。
