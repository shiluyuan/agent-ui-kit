# 产品事件配置、AG-UI 1.0 与中文工作台

[可视化配置器与紧凑中文工作台](designer.md) · 在仓库根目录运行 `npm run demo:designer`，预览 React 或 Vue 3，调整事件、排版、折叠与配色，导出 JSON。

面向产品开发者。当前源码候选组合为 UI Kit `0.24.0-rc.1`、Kernel Node Client `0.7.0-rc.2`、Host SDK `0.5.0-rc.1` 和 Rust worker `0.6.4`。已有项目继续按自己的锁文件运行。本文区分已实现的接口和后续工作。

## 先看效果

在 UI Kit 仓库根目录使用 Node 24 执行 `npm ci` 和 `npm run demo:workbench`，打开终端打印的本机地址。选择 React 或 Vue 3，点击重新播放，拖动进度条检查每一步，切换事件集比较同一份历史。页面使用合成数据，示例的结果和跳转只显示回调信息。源码见[回放页面](../examples/workbench/demo.jsx)。不需要模型、数据库或 Ark。

## 设计决策

1. **运行能力归后端。** Kernel 管进程、事件顺序、租约、工具和状态。宿主管数据授权、持久化、计时和业务证据。引擎没有暴露的能力要标为不可用。
2. **外部协议先适配。** AG-UI 的 31 种上游事件、Kernel 的 32 种运行时事件和 UI Kit 的 32 种事件是三个独立集合。后两个数目相同，名称和含义不同。按来源选一个适配器，再分配本地稳定 ID 和连续序号。
3. **先恢复状态，再选事件和视图。** 先归并完整的已授权 UI 事件。`profile.accepts` 控制业务监听器，`profile.ui` 依事件族决定展示哪些条目。五种工具事件可以只更新一行。只监听完成事件不会抹掉同一工具此前的进度。隐藏不等于授权，敏感内容应在服务器删去。
4. **产品独立选外形。** [创建器](create-agent.md)提供对话、侧栏、浮窗、编辑助手、多会话工作台和并行讨论。事件集、[过程详细度](presentation.md)、[排版](typography.md)、主题和业务卡片各自配置。只用核心包也可完全自绘。
5. **过程与结论分区。** 公开摘要、工具活动和过程说明放在正文之前。正式回答直接流式显示。在回答后按需组合图表、引用、筛选条件、计算口径和核心 SQL。业务服务负责提供可信数据和行为权限。

## 事件集与接入

| 参数 events | 数量 | 产品与新增能力 |
| --- | ---: | --- |
| `chat` | 10 | 精简问答。运行开始与状态、消息增量与终稿、审批和追问各三种，默认隐藏过程说明 |
| `assistant` | 20 | 默认。再加公开摘要两种、工具五种、活动两种、产物一种 |
| `workbench` | 30 | 再加消息快照、任务关联与更新、扩展、用量、委派、输入回执、差异、终端、诊断。默认选用工作台布局 |
| `all` | 32 | 再加运行选项和能力。开发工作台可搭配 `preset: "professional"`。事件数不等于可见控件数 |
| 字符串数组 | 0–32 | 精确列出事件名，可叠加 `include`，最后执行 `exclude`，未知事件抛错。完整目录见 [uiEventProfiles](../src/core/product-profile.ts) |

```tsx
import "@shiluyuan/agent-ui-kit/styles.css"
import { createProductProfile } from "@shiluyuan/agent-ui-kit/core"
import { AgentUI, Conversation, ExecutionEvidence } from "@shiluyuan/agent-ui-kit/react"

const profile = createProductProfile({
  events: "workbench",
  layout: "workbench",
  display: { processGroups: "adaptive", terminal: "hidden" },
  typography: { preset: "data", fontSizeBody: 14, lineHeight: 1.55,
    paragraphGap: 6, fontSizeCode: 13 },
  tokens: { processSize: 12.2, processLeading: 1.55, processIndent: 22,
    processHeight: 28, timeSize: 11.5, titleSize: 16,
    tableSize: 13, tableLeading: 19, cellPadding: 6 }
})

const sidebar = createProductProfile({
  events: "chat", include: ["tool.started", "tool.completed"],
  preset: "standard", display: { tools: "summary" },
  typography: { preset: "chat", fontSizeBody: 13, lineHeight: 1.5 }
})

// state 是已归并的会话，按需附上 timing 和经过授权的查询记录。
function Answer({ state, runId, timing, records, describeTool, onResult, onQuery }) {
  return <AgentUI {...profile.ui} theme="light">
    <Conversation state={state} preparingRunId={runId}
      process={{ describeTool, collapseOnComplete: true }}
      timingForRun={id => timing.get(id)} />
    <ExecutionEvidence state={state} runId={runId} records={records}
      onResult={onResult} onQuery={onQuery} />
  </AgentUI>
}
```

`preparingRunId` 是正在等待首条可展示内容的运行 ID，开始输出后可清除。在有多轮历史的产品中，按回答所在位置挂载对应证据。事件配置不改变消息顺序。审批与追问默认保留，若配置为 `host`，请用 `selectInbox` 在独立收件箱中处理。产品级的 `tokens` 优先于排版值，只装载受信主题。对用户保存的偏好使用排版模块的数值校验和导入导出。

Vue 3 导入 `@shiluyuan/agent-ui-kit/vue` 的同名组件。使用 `selectTimeline(state, profile.ui)` 获取行，在 `AgentUI` 中按行渲染，并为每行绑定稳定的 `row.key`。`row.kind === "process"` 时使用以下组件。一般条目继续用现有的消息、审批和活动组件。回放示例只产生过程与消息两种行。

```vue
<ProcessTimeline :process="{ state, runId: row.runId, entries: row.entries,
  timing: timing.get(row.runId), describeTool }" />
<ExecutionEvidence :evidence="{ state, runId, records, onResult, onQuery }" />
```

## 中文工作台交互契约

- 消息使用系统字体、苹方、Segoe UI、微软雅黑回退，代码使用等宽字体。工作台正文 14px / 1.55，标题 16px 和 14px、600，段落 6px，相邻列表项 2px。表格 13px / 19px，上下 6px。过程 12.2px / 1.55，桌面控件最低 28px，触控最低 36px，详情缩进 22px。`styles.css` 已含工作台样式，也可单独引入 `workbench.css`。
- 首条内容前显示「正在准备回复」。独立的 `ProcessTimeline` 由宿主传入 `preparing`。仅收到可公开且非空的摘要才显示「思考中…」。摘要结束默认折叠，有时间显示「思考了 N 秒」，否则显示「已思考」。只含摘要时无外层面板。模型只提供活动时可展示活动，禁止补造思考内容。
- `adaptive` 将同轮连续的公开摘要、工具和过程说明合并。正文、审批等条目会分段，避免改变顺序。需要整轮统一折叠可直接使用独立 `ProcessTimeline`，只传 `state` 与 `runId`，审批和正式回答单独渲染。分段时调用次数属于该段，总耗时属于该轮。
- 运行中展开，终态收起。暂停等待输入不算成功。`expandWhileRunning`、`collapseOnComplete`、`collapseSummaries`、`respectManualToggle`、`showToolCount`、`showDuration`、`showFailures` 可独立配置。用户在当前组件上的手动选择优先，设 `respectManualToggle: false` 可在阶段变化后重用默认行为。
- [Kernel 计时](https://github.com/shiluyuan/agent-kernel/blob/main/docs/process-recorder.md)只计算可验证的时间窗口。没有时间就省略，不将并发工具耗时相加。`describeTool(tool)` 只返回允许展示的 `name`、`preview`、`arguments`、`result` 字符串。未提供时不直接渲染原始参数与返回值。
- `ExecutionEvidence` 要求成功的同会话、同运行、同调用和可信查询回执。记录为 `{ sessionId, runId, callId, statementId, purpose, executedSql, supportsAnswer: true }`。后端验证查询成功、用户有权读取、结论实际引用后再提供记录。组件按调用和语句 ID 去重，无法自行验证数据库事实。SQL 用 `SqlCode` 以文本高亮并显示行号。默认展开，可整体折叠。`onResult` 和 `onQuery` 由业务方实现并重新鉴权。普通 SQL 教学继续用 Markdown 代码块。

## AG-UI 1.0 对照与边界

依据 [AG-UI 官方事件清单](https://github.com/ag-ui-protocol/ag-ui)及[状态](https://docs.ag-ui.com/spec/1.0/events/state)、[思考](https://docs.ag-ui.com/spec/1.0/events/reasoning)、[子执行](https://docs.ag-ui.com/spec/1.0/events/subagents)规范。`agUiFamilies` 和 `agUiEventTypes` 从 `@shiluyuan/agent-ui-kit/adapters/ag-ui` 导出。下表描述已有处理路径，未声称通过完整协议认证。

| 事件族 | 数量 | 接入策略 |
| --- | ---: | --- |
| 运行与步骤 | 5 | 开始、结束、异常投影到本地运行。`steps: true` 将配对步骤转为有修订号的活动。中断通过 `interrupt` 回调提供业务交互，跨轮恢复归宿主 |
| 文本 | 4 | 开始、增量、结束、压缩块按消息身份聚合，显式结束后不重复提交 |
| 工具 | 5 | 聚合参数和压缩块，参数结束只进入待执行。仅收到外部结果时状态保留 unknown，实际执行时间和成功需要可信后端证明 |
| 状态 | 3 | `initialState`、`onState` 接收根运行快照和 JSON Patch，缺基线、非法指针或补丁失败不覆盖旧状态。`onMessages` 在宿主接收消息快照，`reconcileAgUiMessages` 保留原位置和来源未接管的本地摘要或活动。禁止把全量历史再次当作新消息追加 |
| 公开思考与加密值 | 7 | 只有来源保证可公开时启用 `publicSummaries: true`。按段聚合，`onReasoningBoundary` 只传身份和边界。加密值不进入展示或通用扩展。宿主须独立审查快照中的内容 |
| 活动 | 2 | 在独立基线上应用增量，`activity` 白名单映射为本地活动。失败后拉取可信快照 |
| 子执行 | 3 | 开始、完成、失败按子运行归属，文本和工具续帧继承已知主体，冲突或歧义拒绝。共享状态交给根运行 |
| 透传 | 2 | `CUSTOM` 和 `RAW` 仅通过明确的 `extension` 处理，按名称和结构白名单映射，不直接渲染任意载荷 |

```ts
import { createAgUiAdapter, reconcileAgUiMessages } from "@shiluyuan/agent-ui-kit/adapters/ag-ui"

// 每条有序来源流独立创建，完整重放时重建。store 是已鉴权的宿主线程存储。
const accept = createAgUiAdapter({
  steps: true,
  initialState: () => store.current(),
  onState: (next, root) => store.replaceState(root, next),
  onMessages: (incoming, root) =>
    store.replaceHistory(root, reconcileAgUiMessages(store.history(), incoming))
})
for await (const frame of upstream) {
  const drafts = accept(frame)
  await commitAuthorizedDrafts(drafts)
}
```

适配器回调是同步的。生产系统须在外层校验来源 schema、身份、帧大小、事件频率和顺序，在同一事务中保存快照、草稿和来源游标。还需验证断线后的基线和消息接管范围。`extension` 是受信任的兜底回调，未配置快照回调时也应拒绝未知类型。更多边界见[适配器文档](adapters.md)。

## 实施顺序与验收

| 阶段 | 范围 | 通过条件 |
| --- | --- | --- |
| P0 · 当前源码 | 事件选择、只读计时、状态补丁、摘要、双框架紧凑过程、SQL 证据、示例和版本清单 | `npm test`、`npm run test:workbench`、已有过程和排版浏览器测试。双框架检查 320px 无页面横向滚动，控件可展开，失败保留，隐私片段无泄漏。候选包在隔离安装中验证模板及升级回退 |
| P1 · 协议互通 | 锁定官方 schema 和测试数据，加入双向 resume、断线恢复、并发子执行、前端工具取消与重试、状态版本冲突恢复 | 对 31 种事件逐条做正向和异常夹具，用两个外部 AG-UI 服务跑中断恢复。重复提交无副作用，错误来源不会串线，重放和实时投影一致 |
| P1 · 配置产品化 | 已提供可视化配置器、版本化 JSON 和按层覆盖接口。后续接入能力协商、创建器和跨设备偏好存储。公开国际化文案和图标插槽 | 同一记录切换主对话、悬浮助手、侧栏、工作台和代码审阅，保留焦点、草稿、审批、滚动锚点，未知字段和缺失能力有提示 |
| P1 · 数据应用 | 接入真实查询服务、图表、证据引用、筛选器和口径组件。统一查询台跳转与行列级授权 | 有检查结果的查询才能成为证据。查询失败、跨轮、撤权、普通 SQL 例子都不会成为核心 SQL。图表和查询结果与引用版本一致 |
| P2 · 规模和治理 | 大历史虚拟化、批量流式更新、只读检视、审计导出脱敏、RTL、键盘与读屏、深浅主题回归 | 在固定设备上记录万条事件的首屏、峰值内存、输入延迟和重放用时，建立回归阈值。再做长时间断网、并发和恢复演练 |

迁移时先在测试项目固定四个版本。对同一份脱敏事件并排回放旧版与新配置，确认权限、最终正文和交互状态一致。自适应布局是显式选项。回退时恢复原归档、锁文件和展示配置，保留原始事件日志。
