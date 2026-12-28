# 公共事件目录

选择一个来源能力集，再选择当前页面怎么显示。前者决定宿主可以产生什么，后者决定已授权数据在页面上的呈现。默认最小会话只需要运行状态和正文；同一个运行时可以服务一个简洁聊天窗口和一个详细执行面板。完整字段、可空性和枚举以 [JSON Schema](contracts/ui-event.schema.json) 为准。

| 能力族 | 事件 | 身份与必需语义 | 默认视图 |
| --- | --- | --- | --- |
| 运行 | `run.started`、`run.status` | runId 属于一个执行尝试；可选 parentRunId/agentId 标识委派 | 当前状态、子执行树、失败原因与可用动作 |
| 当前轮补充 | [`prompt.injection`](contracts/prompt-injection.md) | clientRequestId 和投递状态，独立于 `input.receipt`，不含正文 | 在详细视图显示回执 |
| 诊断 | `run.diagnostic` | 已公开的原因码，实际终态由 `run.status` 决定 | 运行失败或中断时显示对应说明 |
| 正文 | `message.delta`、`message.completed` | messageId、role、text；delta 追加，completed 的 text 为完整终稿；可选结构化 parts | 用户/助手消息，Markdown、引用和附件 |
| 公开摘要 | `reasoning.delta`、`reasoning.completed` | messageId、text、visibility=public-summary | 可折叠摘要，可隐藏 |
| 工具参数 | `tool.input.delta`、`tool.input.ready` | callId、name；delta 为尚未完成的参数文本，ready 为完整结构 | 同一工具卡更新参数预览 |
| 工具执行 | `tool.started`、`tool.progress`、`tool.completed` | 实际开始、带消息的可选量化进度、真实终态与结果 | 摘要/详细工具卡；允许失败、拒绝、取消或结果未知 |
| 问答 | `interaction.requested`、`interaction.answered`、`interaction.expired` | requestId、一组带 ID 的问题；回答按问题 ID 提交；失效给出原因 | 单选、多选、文本输入，支持多个独立待答项 |
| 审批 | `approval.requested`、`approval.resolved`、`approval.expired` | requestId、可选 callId、动作摘要和宿主允许的选项；resolved 指向原选项 ID | 权限卡或宿主统一待办入口 |
| 活动/计划 | `activity.snapshot`、`activity.delta` | activityId + revision；完整步骤列表或带 baseRevision 的更新 | 一张可更新的计划、步骤或进度卡 |
| 后台任务 | `task.linked`、`task.updated` | taskId 是长任务身份，originRunId/originMessageId 关联原对话；后续修订可绑定新的 currentRunId | 在原消息处保留任务卡，跨轮刷新 |
| 产物 | `artifact.saved` | artifactId、version、title、mediaType；同版本只出现一次 | 产物卡、经授权的预览与下载 |
| 用量 | `usage.observed` | observationId、revision、scope、mode 和已知计数 | 可选用量栏；默认不上屏刷消息 |
| 宿主扩展 | `extension.published` | 注册的命名空间、kind、实体 ID、修订号、JSON 数据 | 已注册的业务卡片；未注册时仅显示可公开的 fallback 或忽略 |

## 状态转换

**Run。** `run.started` 表示宿主已认领并开始本次执行。排队可先收到 `run.status(queued)`。运行中可出现 `running`、`waiting_input`、`waiting_approval` 或 `waiting_children`。`succeeded / failed / cancelled / interrupted / paused` 关闭本次尝试；paused 在同一线程中通过新 Run 续接。用户点击停止仅进入本地“提交中”，服务端回执确定真实终态。审批卡数量和待答问题各自计算，有一条 pending 不能据此断定整个前台执行已停住。

**执行限制与排队。** Kernel 的 `answer.incomplete.length`、`.context`、`.budget`、`.turns` 警告保留为原因码。DSH 达到最大输出长度和 Claude 的最终限制信号都要等 `run.closed` 决定运行结局，已收到的回答仍可阅读。结构化的准入失败映射为 `runtime.admission.timeout`、`.overflow` 或 `.draining`。自定义视图使用 `runDiagnosticMessage(code, "zh")`，未知原因返回 `undefined`，由宿主显示通用提示。不要直接展示供应商错误文本。

**工具。** 按 `(sessionId, runId, callId)` 更新，即使两个工具同名同参也分别显示。合法来源可能跳过中间阶段：只有完整参数就直接 ready，只有结果就直接 completed。权限卡用 callId 与工具卡关联；批准表示允许执行。只有引擎或宿主能证明开工，才显示“执行中”。Run 闭合时未确认的调用显示“结果未知”。参数碎片按文本处理，完整结果由 `tool.input.ready` 替换；界面不会以未闭合 JSON 驱动操作。

**问答和审批。** 请求身份与执行身份绑定。`approval.resolved.optionId` 必须来自对应请求的 options。允许一次、会话内允许、长期允许只展示宿主允许并可兑现的选项。`interaction.answered` 依据原问题校验答案。普通 Run 关闭时失效其剩余请求；服务端排空时尽量先发显式 expired 回执。跨 Run 的 AG-UI continuation 见[适配规则](adapters.md)。

**活动。** snapshot 是完整可阅读的实体，revision 从 1 起严格递增。delta 的 baseRevision 必须等于已持有版本；可更改标题、状态或替换完整 steps 数组。每个 step 有稳定 ID，重排保持展开状态。缺初版、跳版或重复版本内容冲突时补读新快照。上游没有分母时用不定进度，只有可靠的 completed 和 total 才显示比例。

**后台任务。** `task.linked` 在宿主真正接单后创建。一次任务可以经历多次执行；`task.updated` 在会话作用域发布完整的最新任务摘要。`revision` 表示状态版本，不等同于尝试次数。任务重试时 revision 前进并更换 currentRunId；旧 Run 的消息、审批、工具仍留在原尝试。关闭聊天页或前台 Run 不改变任务状态。

适配器可以使用 `projectTaskSnapshot` 生成这两类事件。它只接受宿主已经授权的任务快照，统一把 `pending`、`completed`、`canceled` 等来源状态归一化为公共状态，并校验任务 ID、标题和修订号。首次接单必须提供 `originRunId` 或 `originMessageId`；后续 `task.updated` 使用会话级 `runId: null`。MRI 的研究任务和 Loom 的后台任务都应沿用这一层，产品适配器只保留自己的可见性和归属校验。


**产物和引用。** 正文中链接某个文件、工具返回路径、宿主确认保存版本是三个不同事实。只有最后一种产生 `artifact.saved`。消息的可选 parts 支持 text、citation 和 attachment；资源通过 resourceId 交宿主读取。客户端显示的是经过该用户授权的引用，保存版本不会自动加载任意外部 URL。

## 选用示例

| 场景 | 可用能力 | 当前视图 |
| --- | --- | --- |
| 简单对话 | 正文、运行；按需要加引用 | 消息与停止按钮 |
| 带工具的助手 | 加工具、问答、审批 | 工具默认摘要，需处理事项保持可达 |
| 长任务应用 | 加计划、后台任务、子执行、产物 | 原会话任务卡 + 折叠步骤 + 产物入口 |
| 自有设计系统 | 沿用相同能力 | 按实体选择状态，用宿主渲染器绘制 |

如果服务端只授权查看工具摘要，就只传摘要。面对完整授权数据，`display.tools = "hidden"` 只改变可见性，状态归约和恢复仍然运行。后端能力协商、法律/业务访问策略、前端视觉设置各自生效。

累计文本快照、当前轮输入回执、子 Agent 观察和无正文失败的字段与渲染方式见 [Loom 与 Ark 接入指南](host-scenarios.md)。

工作区事件包含 `diff.updated` 和 `terminal.output`。运行中的能力与可选项分别由 `run.capabilities` 和 `run.options` 表示，可用于按引擎显示操作。[逐事件回放](examples/workspace.jsonl) · [组件参数](external-apps.md)
