# 界面配置器与紧凑中文工作台

[组件、配置继承与 --design 生成项目](studio.md) · [AG-UI 一致性与重连](ag-ui-recovery.md)

UI Kit `0.21.0-rc.1`。使用仓库源码和 Node 24，先执行 `npm ci`，再执行 `npm run demo:designer`。访问终端打印的地址。无需模型、数据库或业务凭据。回放在本机使用合成记录，面板中的时间来自样例数据。

## 复现一段回答

1. 选「中文数据工作台」和「知识检索」。初始为查看历史时人工展开整轮和第一段公开摘要的效果，可以点击工具名查看参数和结果。
2. 点「完成状态」检查默认收起，点「回放」观察准备、思考、工具执行、流式正文和收尾。点击过程按钮可改变展开状态，用底部进度条定位阶段。手动选择默认优先，切换场景或重播会重置。
3. 切换「仅思考」检查没有外层工具面板。切换「工具失败」检查收起时保留异常数量。切换「数据查询」检查默认展开的核心 SQL 和只读结果。示例不连接真实查询台。
4. 右侧可改排版、交互、事件和配色。事件选项按实际 UI 协议提供 32 项。预设为 10、20、30、32 项，可继续单选和搜索。相同事件族更新同一条目。底部命中统计展示当前已回放记录中真正匹配的事件。10 项对话预设隐藏过程说明。只有工具完成事件可用且有可信证据，才渲染核心 SQL。
5. 浏览器只保存最近一份本机配置。点「导出 JSON」保存不同产品的副本。导入之前会校验格式和完整性。导入失败保留当前设置。可切换 React 或 Vue 3，使用侧栏按钮检查 320px 布局。点击「隐藏配置面板」进入宽幅模式，按 Esc 返回。
6. 需要无工具栏的固定对照时，在本地地址加 `?view=answer`。可附加 `&framework=vue` 或 `&scene=sql`。此视图始终用内置工作台预设，不读取本机偏好。

## 在产品中使用

```ts
import {
  createAgentDesign, importAgentDesign, exportAgentDesign, resolveAgentDesign
} from "@shiluyuan/agent-ui-kit/core"
import "@shiluyuan/agent-ui-kit/styles.css"

const product = createAgentDesign("workbench")
// 使用配置器导出的文件时改为 const product = importAgentDesign(jsonText)
const merged = createAgentDesign(product,
  { behavior: { showPreviews: false } }, // Bot
  { metrics: { processIndent: 22 } },     // 会话
  { metrics: { fontSizeBody: 14 } }       // 用户偏好
)
const jsonTextForStorage = exportAgentDesign(merged)
const config = resolveAgentDesign(merged)
```

按顺序覆盖同名字段，`metrics`、`colors` 和 `behavior` 各自合并，`events` 整组替换。四种起点为 `workbench`、`assistant`、`sidebar` 和 `coding`。生成的是纯数据。`version: 1` 格式仅允许已知字段、有限数值、布尔开关、规定的枚举和六位十六进制颜色。文件限 32 KiB，导入函数另限制 32768 个字符。未知版本、重复事件和任意 CSS 表达式都会被拒绝。内置的配置器展示和编辑最终配置，按用户或会话分别存储由宿主负责。

### React 主对话

```tsx
import { AgentUI, Conversation, ExecutionEvidence } from "@shiluyuan/agent-ui-kit/react"

<AgentUI {...config.ui} theme="light">
  <Conversation state={state} preparingRunId={pendingRunId}
    process={{ ...config.process, describeTool: safeToolSummary }}
    timingForRun={runId => timings.get(runId)} />
  {config.evidence.enabled &&
    <ExecutionEvidence state={state} runId={runId} records={records}
      initiallyOpen={config.evidence.initiallyOpen}
      onResult={showResult} onQuery={openQuery} />}
</AgentUI>
```

`safeToolSummary` 应只返回允许公开的 `name`、`preview`、`previewTruncated`、`arguments` 和 `result`。没有业务格式化器时不会直接输出原始参数和结果。`notice` 是可选的公开环境说明，请按当前运行传入。多轮对话中请在每轮的回答之后单独挂载对应证据。

### Vue 3 与自定义时间线

使用 `selectTimeline(state, config.ui)`，按 `row.key` 渲染各行。`AgentUI` 使用 `v-bind="config.ui"`。对于 `row.kind === "process"` 可传入以下组件，其他条目继续由宿主展示，尤其要保留审批和追问。完整双框架渲染代码见[预览示例](../examples/designer/preview.jsx)。示例仅产生过程和消息两种行。

```vue
<ProcessTimeline :process="{
  ...config.process, state, runId: row.runId, entries: row.entries,
  timing: timings.get(row.runId), describeTool: safeToolSummary
}" />
```

`initialDisclosure: { process: true, summaries: ["summary-id"] }` 可恢复某条已结束记录的展开状态。默认不传，保留自动收起。`summaries` 用公开摘要消息 ID，不传摘要文本。展开偏好按用户、会话和运行隔离，不在配置 JSON 中保存。没有公开摘要时不展示思考时长或模拟内容。

### 事件和数据边界

`config.accepts(event)` 仅供归并已授权事件之后的监听器使用。不能在持久化、断线恢复、审批或权限检查之前过滤事件。记录层根据真实开始和完成事件提供时间。展示层不推测缺失的耗时。功能开关控制可见性，服务端仍需完成鉴权、脱敏与查询证据验证。见[事件映射及计时](product-profiles.md)。

## 回归

- `npm test` 包含序列化、非法配置和多层覆盖测试。
- `CHROMIUM_PATH=/path/to/chromium npm run test:designer` 在 React 和 Vue 下检查 1023 × 280 对照视口的十个位置、工具耗时、折叠、SQL 查看、四种事件集与自定义项、文件回读和 320px 宽度。
- `npm run test:workbench` 回归旧工作台示例。浏览器测试需要本地 Chromium，未设置 `CHROMIUM_PATH` 时使用 Playwright 的默认安装。
