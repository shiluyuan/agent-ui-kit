# 工作台中的公开过程与结果

[会话工作台](conversation-workspace.md) 的 `TurnHistory` 可以同时显示执行状态、公开过程和回答正文。React 与 Vue 共用同一个投影和一套选项。[本机示例](../examples/workspace/sessions/) 已启用显示设置与运行时展开。

## 启用显示设置

在组件外创建一份稳定的配置。React 使用 `<TurnHistory workspace={workspace} options={options} />`，Vue 使用 `<TurnHistory :workspace="workspace" :options="options" />`。

```ts
import { createAgentDesign, type TurnHistoryOptions } from "@shiluyuan/agent-ui-kit/core";

export const options: TurnHistoryOptions = {
  configure: true,
  liveProcess: true,
  granularity: "medium",
  initialDesign: createAgentDesign("workbench", {
    metrics: { fontSizeBody: 14, lineHeight: 1.55 },
    behavior: { collapseOnComplete: true, showDuration: true },
  }),
};
```

默认按需读取历史过程，粒度为中。启用 `configure` 后，用户可以切换粒度、调整正文字号与行距、选择事件和组件、控制运行时展开及完成后收起。界面配置的导入导出使用 `AgentDesign` 协议，只保存显示配置。当前粒度、展开位置、会话标识、草稿、运行数据和宿主函数均不进入导出的 JSON。

| 粒度 | 屏幕内容 |
| --- | --- |
| 粗 `coarse` | 最新展示项、已加载的工具调用数、最长单次工具耗时和异常提示 |
| 中 `medium` | 公开阶段、可展开的思考摘要、工具状态、进度、公开预览和耗时 |
| 细 `fine` | 展开公开思考摘要，允许逐次查看工具参数与结果的公开摘要 |

## 从 Rust 内核到页面

宿主先对事件鉴权、裁剪，再由 `readRunDetails` 按运行返回分页数据。浏览器只需要现有的 Host 接口。显示设置不能替代服务端鉴权和脱敏。

- `reasoning.delta` 和 `reasoning.completed` 仅在 `visibility` 为 `public-summary` 时展示。完成事件提供完整公开摘要。缺少标记的文本会被忽略。
- 工具用 `callId` 配对。页面展示名称、状态、合法的数值进度。只有宿主明确提供 `{ visibility: "public-summary", summary: "…" }` 的输入或输出才能作为摘要展示。本机示例在服务端剔除原始工具输入、输出和错误文本。
- 公开步骤用 `activityId` 与修订号合并。增量必须匹配当前 `baseRevision`。审批和交互事件只显示操作类别。回答正文来自当前窗口中的 `answer`。
- 只有首个开始记录和结束记录都有有效时间戳且顺序正确时，才展示该段耗时。并行调用不会被相加作为总耗时。
- 启用 `liveProcess` 后，执行中的轮次可以自动展开。应用仍按原有节奏调用 `workspace.sync()`。已展开的过程从上次 `through` 之后追读。还有历史页时先由用户点击“更多过程”。累计达到 500 条事件后也转为手动读取。收起或离开会话会取消正在进行的读取。

## 在同一份结果中切换视图

调用 `readResult` 前，当前回答的 `files` 必须列出目标资源及版本。预览最多保留 16,384 个 UTF-16 码元。截断内容只显示文本节选。完整的 CSV 表格、SQL 文本、JSON 数据集和以下组合结果可以切换到相应视图。

```json
{
  "data": {
    "columns": ["区域", "工单"],
    "rows": [["华北", 128], ["华南", 71]]
  },
  "sql": "SELECT region, count(*) FROM tickets GROUP BY region",
  "references": [
    { "title": "工单月报", "location": "第 3 页", "excerpt": "含已解决工单" }
  ],
  "changes": [
    { "path": "count.sql", "before": "COUNT(DISTINCT region)", "after": "COUNT(*)" }
  ]
}
```

每个字段均可独立省略。数据集也可直接使用顶层 `columns` 和 `rows`。首列是筛选项与横轴标签，数值列用于图表。表格支持筛选、排序和导出。引用只展示标题、位置和摘录。文件中的 HTML、回调描述和远程地址均不会自动执行或加载。

SQL 默认只读预览。产品可以通过 `options.results.query(file, sql, signal)` 注入受控查询，返回 `Promise<Dataset>`。行级评论通过 `options.results.comment(file, note, signal)` 注入。宿主需要在服务端重新验证当前身份、运行、资源版本与操作权限，处理取消信号，并对查询实施只读限制和资源配额。切换文件或关闭预览时，组件会取消未完成的请求。

连续打开同一次运行中同一资源的两个完整版本时，“代码审阅”默认显示这两版的逐行差异。窗口刷新发现旧版本不再可见时移除对比。当前版本也不可见时关闭预览。

“编辑副本”支持选区替换、保存临时版本、与最新版对比、恢复为新版本和下载已保存的纯文本。临时历史只保留在本次预览中。关闭预览、切换资源或离开会话前，请下载需要保留的副本。此操作不会写回宿主或发送消息。

## 验证

运行 `npm test`，再通过 `CHROMIUM_PATH` 指向可用的 Chromium，执行 `node test/turn-display-browser.mjs`。默认覆盖 React 和 Vue 的 380 与 1280 像素布局。另设 `TURN_VIDEO` 为目录时，脚本会录制 1280 × 800 的双框架操作视频，需提供 Playwright 可用的 FFmpeg。该专项测试使用可复现的合成事件与结果。实际内核接线另见 `test/sessions-browser.mjs`。
