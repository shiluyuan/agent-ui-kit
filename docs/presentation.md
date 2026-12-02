# 一个会话，多种事件视图

宿主先把当前用户有权看到的来源事件映射成 UI 事件，按会话顺序持久化。视图配置作用在归约后的条目上。更换展示方案、展开工具、打开产物或把审批移到侧栏都可以直接使用当前状态，也可以基于检查点重新构建视图。

| preset | 适用视图 | 默认呈现 |
| --- | --- | --- |
| compact | Bot 聊天和小屏入口 | 正文、任务摘要、产物链接、待办；收起过程噪声，隐藏带 commentary 标记的过程消息 |
| standard | 通用对话 | 延续已有默认值，工具和公开摘要可展开，产物用卡片展示 |
| detailed | 开发工作台、运行检查 | 展开工具、公开摘要、计划和用量，展示命令输出、差异、输入回执和子执行 |

React 的 AgentUI 和 Conversation，以及 Vue 的 AgentUI 与 useTimeline，使用相同的 preset 和 display。未指定 preset 时继承父配置。显式 preset 从该预设开始，再应用当前层的 display 覆盖。density 只控制视觉间距。命名空间可通过 extensions 白名单挑选。只接收已公开的推理摘要。

```tsx
<AgentUI preset="compact" display={{ artifacts: "card", tasks: "detailed" }}>
  <Conversation state={state} />
</AgentUI>
```

需要把连续的工具与公开摘要折成一行，可设置 display={{ processGroups: "collapsed", tools: "summary", reasoning: "collapsed" }}。分组按运行归属区分，不会合并权限请求、提问、交付物或最终回复。React 提供默认折叠控件。Vue 可通过 useTimeline 的 rows 和 scoped cards 实现宿主布局。

打开 approvals 或 interactions 的 host 模式时，宿主用 PendingList 的 routedOnly 或 Vue 的 inbox 展示当前待办。默认内联的待办即使来自隐藏的子执行，或者已经落在历史分页之外，也会保留入口。自定义卡片只处理符合当前配置的条目。没有公开 fallback 的扩展需要宿主提供渲染器。

## 精确选择条目与布局

`display.entries` 可选择 message、reasoning、tool、approval、interaction、activity、task、artifact、delegation、diff、terminal、usage、input、extension。默认值为 all。待处理的内联审批和提问在选择列表外也能到达。纯产物页可用以下配置，并把收件箱放在导航区。运行错误和断线提示由 React Conversation 的状态区域独立展示。

```tsx
<AgentUI display={{
  entries: ["artifact"], artifacts: "card", approvals: "host", interactions: "host"
}}>
  <Conversation state={state} actions={actions} capabilities={capabilities} />
  <PendingList routedOnly state={state} actions={actions} capabilities={capabilities} />
</AgentUI>
```

简洁聊天中也可以区分业务产物。例如 `display={{extensions: ["loom.preview"], tools: "summary"}}` 只允许该命名空间的扩展条目进入渲染器。切换到详细模式仍只接收宿主已经发布的事实。

Vue 的子组件可以调用 `const view = useTimeline(() => live.value.state)`。用 `view.value.rows` 渲染按配置选出的条目或过程组，用 `view.value.inbox` 渲染交给宿主的待办。ApprovalCard 和 InteractionCard 分别接受 resolveApproval 和 answer。后者支持文本、单选、多选、失败重试以及等待真实回执。自定义视图单独传入 useTimeline 的 display 时，可将返回的 display 字段作为单卡的 mode。宿主可以将当前 preset 保存到自己的用户偏好；恢复页面时用同一份会话检查点。

## 在侧栏复用一张审批卡或问答卡

React 的 `Approval`、`Interaction` 和 Vue 的 `ApprovalCard`、`InteractionCard` 都可放在固定的面板位置。宿主传入当前的 `sessionId` 和归约器生成的 `entry`。同一请求更新或切换外观时保留草稿和提交状态。切换会话或选中另一条请求时，新卡从空白状态开始，即使两条请求使用同一个问题 ID。旧请求的延迟回执只对应旧操作。已提交的决定和答案仍由宿主事件确认。

## 已验证的来源边界

| 宿主 | 本版本实际经过的接入路径 |
| --- | --- |
| Ekko Studio | `/adapters/ekko` 将授权的原生 RunTaskPlan 映射为一张按 revision 更新的计划卡。计划结束但仍有未完成项时显示 ended。 |
| Orca | `/adapters/orca` 处理结构化工具块的运行中和完成回执；保留稳定 callId。未确认的结果显示 unknown。宿主在同一个调用有多个快照时按实际生命周期变化发布，只传已经授权的输入输出。 |
| OpenMausBot | `/adapters/openmausbot` 支持对话、工具调用和可选命令输出。用其原始 ACP 工具结束函数验证相同 callId 在不同运行之间互不覆盖。 |
| Ark | `/adapters/ark` 导出 projectArk，支持 outbox 中的消息快照、后台任务与产物版本。 |
| Loom、MRI | `/adapters/loom` 和 `/adapters/mri` 连接原生工具和归档，版本与原生预览由宿主管理。 |

上述入口覆盖表内路径。Ekko 的账号级收件箱、Orca 的原生权限、OpenMausBot 的问答仍须由宿主把已授权请求与回执映射为 approval / interaction。完整产品中的桌面、VM、文件管理和业务权限由原应用提供。使用 Kernel 的新宿主可以直接走 /adapters/kernel。CI 在固定的三个上游提交上执行原生生产函数；本地验收覆盖了 Ark、Loom、MRI 的原生模块与浏览器。

### 在长会话中翻页

React 的 `<Conversation pageSize={50}>` 初次显示最近 50 条独立记录。点开上一页后以条目标识保存历史边界，后续流式回复和新记录继续追加。未处理的审批可跨页显示，挂在消息上的任务跟随原消息。页大小控制初始渲染量，展开的历史会保留在 DOM 中。

Vue 自定义时间线可使用相同的分页逻辑。在 `setup` 中调用 `const { timeline, showEarlier } = usePagedTimeline(() => props.state, 50)`，从 `@shiluyuan/agent-ui-kit/vue` 引入该函数和 `vTimelineAnchor`。在包含列表的元素上使用 `v-timeline-anchor="state.sessionId"`，以 `row.key` 为每行的 key，并在 `timeline.hasEarlier` 为真时显示按钮。按钮调用 `showEarlier()`。指令会在翻页或回执移除旧审批时保持可见条目的位置。自定义滚动容器可以使用 `overflow-y: auto`。

### 按运行阶段切换展示

`selectFlowPresentation(state, views, runId)` 从 core 导出，React 和 Vue 共用。views 的 default 提供基础配置，其余阶段可覆写 preset 和 display。单个 runId 只看该运行；省略时汇总会话，优先显示待处理的提问或审批，然后是进行中的运行。全部结束后采用最近启动的运行结果，可配置 paused、failed 和 finished，历史失败不会覆盖后来成功的对话。阶段只决定展示，同一日志和操作回调继续使用。

```js
const views = {
  default: { preset: "compact" },
  active: { display: { tools: "summary", processGroups: "collapsed" } },
  waiting: { display: { approvals: "host", interactions: "host" } },
  failed: { preset: "detailed" },
  finished: { display: { artifacts: "card" } },
};
const { phase, presentation } = selectFlowPresentation(state, views, runId);
const timeline = selectTimeline(state, presentation);
```

侧栏可渲染 timeline.inbox，将待办留在主对话时改用 inline。runId 限定阶段判断；时间线可见条目的选择沿用 selectTimeline 的现有配置。
