# 来源适配与默认映射

新应用可以选择两条路径。使用 Agent Kernel 的宿主选默认 Kernel 投影并持久化；已有 AG-UI 后端的宿主选 AG-UI 适配器。已有自有事件的产品实现来源适配器即可使用同一状态层和组件。

## Kernel → 宿主 → UI

宿主先验证来源身份、会话访问权和执行代次。纯映射函数接收已授权事实与来源关联，返回零到多条 **草稿事件**（type、data、runId）。宿主在事务中分配 id、session 顺序、createdAt，并保存 (executionId, epoch, runtimeSequence, projectionIndex) → UI id。重试只重送既有记录。后端拥有事件发布权，浏览器无需连接 Rust worker。

| Kernel 或宿主事实 | UI 映射 |
| --- | --- |
| 宿主认领 Run / 接收用户输入 | `run.started` / 用户角色的 `message.completed` |
| `runtime.process_bound / runtime.session_bound / run.input_accepted` | 内部执行或回执记录，默认零条时间线事件 |
| `message.* / reasoning.*`（明确可公开） | 保留实体 ID，映射为同名 delta/completed |
| `tool.input.* / tool.started / tool.progress / tool.completed` | 同一 callId 的不同阶段；输入参数、结果分别裁剪到访问范围 |
| `interaction.* / approval.*` | 同名卡片；显示的选项须已获宿主许可；决定以实际回执为准 |
| `activity.snapshot / activity.delta` | 保留实体版本；一次更新一张卡 |
| 原生子会话已绑定与派发 | 宿主分配稳定的 childRunId；`run.started.parentRunId` 指向父执行 |
| `run.closed` | 在持久化执行结果之后投影 `run.status`。queued、paused 等平台状态可由宿主直接产生 |
| 宿主已接单、重试、交付 | `task.linked`、`task.updated`、`artifact.saved` |
| `usage.observed` | 可选上屏；保持统计口径与修订号 |
| 未绑定的会话状态、未知 backend 扩展 | 记录脱敏诊断或映射成已注册且获准的扩展 |

跨仓契约示例使用 `s-1 / r-1 / c-1 / perm-1`。[UI 会话记录](examples/conversation.jsonl)中包含宿主自己生成的用户消息、run.started；Kernel 的准备与清理帧只在宿主内部记录。面向用户的 [Kernel 设计文档](https://github.com/shiluyuan/agent-kernel/tree/main/docs)描述原生侧交换。

## AG-UI 到本项目协议

参见[31 种上游事件的处理策略和工作台接入](product-profiles.md)。其中包含宿主回调、显式启用的能力和保留在服务端的事件。

适配器在接入时固定所支持的上游 schema/版本与中断配置。下表是逐类转换规则。具体兼容状态要通过保存的上游夹具和官方 schema 校验后登记。

| AG-UI 事件 | 转换与边界 |
| --- | --- |
| RUN_STARTED / RUN_ERROR / RUN_FINISHED | 生成 run.started 或 run.status。按实际 outcome 处理成功、取消、错误和 interrupt，读取线程与运行身份。 |
| TEXT_MESSAGE_START / CONTENT / END / CHUNK | 按 messageId 聚合，start 初始化；content 追加；end 用已累计的全文生成 message.completed。chunk 形式先按协议规范还原成逻辑事件。 |
| TOOL_CALL_START / ARGS / END / RESULT | start 固定调用身份；args 产生 tool.input.delta；end 只表示参数生成完毕，可产生 input.ready；结果按可证明的 status 落到 tool.completed。上游只报参数和结果时，中间不合成“已开始执行”。 |
| STEP_STARTED / STEP_FINISHED、ACTIVITY_SNAPSHOT / DELTA | 注册可识别的活动形状后映射成 activity；保留步骤和修订。AG-UI 的 patch 先在来源状态上应用，再转成 Kit 支持的更新格式。 |
| STATE_SNAPSHOT / STATE_DELTA / MESSAGES_SNAPSHOT | 检查授权及来源 schema，在一致高水位上建立或恢复视图。消息快照不是一批刚发出的新消息。 |
| SUBAGENT_STARTED / FINISHED / ERROR | 将来源子执行标识映射为稳定 childRunId；根据归属路由文本、工具和状态，拒绝将其混入父消息。 |
| reasoning 消息、RAW、CUSTOM | 只投影有明确公开语义的摘要，受注册 schema 约束的自定义事件进入扩展；未解密的推理载荷不进入 UI。 |

**交互跨 Run。** AG-UI 的某些中断要求在下一次 run input 中提供 resume，前端工具结果也可能在下一次调用中提交。适配器须按来源语义保存 continuation ID、originRunId 和恢复方法。宿主把受支持的续接操作投影为有明确来源的会话级交互（runId=null，data.continuation 指向 originRunId 与 key），结束的 Run 保留 paused。新 Run 承载实际续接。普通错误中断标记 interrupted。未说明用途的 interrupt 可以显示宿主的受控提示，不自动当作授权请求。前端工具结果由宿主执行和校验；只有可靠的业务回执能生成 artifact.saved。

## 设计参考与可复用经验

- AG-UI 提供传输无关的流式事件、活动快照和子执行归属。[事件模型](https://github.com/ag-ui-protocol/ag-ui/blob/main/docs/spec/1.0/basic/index.mdx) · [工具事件](https://github.com/ag-ui-protocol/ag-ui/blob/main/docs/spec/1.0/events/tool-calls.mdx)
- Ekko Studio 的计划、后台委派和 pending inbox 分别展示了“稳定卡片 ID”和重连恢复待操作事项的价值。[运行时事件](https://github.com/EKKOLearnAI/ekko-studio/blob/ab2d78005bf6111af913f05031ec3890161c144e/packages/ekko-agent/src/runtime/events.ts) · [待处理快照](https://github.com/EKKOLearnAI/ekko-studio/blob/ab2d78005bf6111af913f05031ec3890161c144e/packages/client/src/api/studio/pending-inbox.ts)
- AionCore 把问答和权限定义成不同事件，并用统一状态处理多后端。[SessionEvent](https://github.com/iOfficeAI/AionCore/blob/503a87199eb978790ca77675b39c84b241535bf3/crates/aionui-session/src/event.rs)
- Orca 在同一客户端分别管理问题与权限卡。不同屏幕可以为同一事实选择不同布局。[移动端提示卡](https://github.com/stablyai/orca/blob/88fe7610f3add0ed253cbc30a3c80f03c50fb19e/mobile/src/session/native-chat/input/prompts/use-mobile-native-chat-prompt-cards.ts)
- Vercel AI SDK 的工具流区分参数生成与实际输出。[流协议](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol)

这些项目提供语义对照。库发布自己的事件、样式和扩展契约；业务宿主可独立选用适配器。

## Loom 与 MRI 的原生记录

`/adapters/loom` 的 `projectLoomArtifact` 接收可见的已提交 artifact record 及组织上下文，沿用原生 ID、版本和 MIME；`projectLoomTool` 接收已解析的 daemon 工具事件。Loom 的 Codex 路径会把 reasoning item 包在工具事件中，投影只接受 completed 中明确的公开 summary。调用者可在 `publicInput`、`publicOutput` 中提供已筛选的工具详情。

`/adapters/mri` 的 `projectMriEvent` 按当前项目、会话、轮次和 runId 映射已授权的记录。工具参数流与执行回执使用 runtimeCall 关联，只有缺少原生标识的执行回执才使用 call。默认仅发布工具名称、状态和进度；宿主可针对特定事件启用 `includeToolDetails`。公开思考摘要沿用终稿；仅报告 thinking 的心跳不会生成摘要。项目级的 `artifact.published` 还需匹配档案保存的会话和轮次。已归档的 document 初始版本为 1；其他支持修订的产物需要宿主提供可读取的 `artifactVersion`。生产宿主应先校验可见性，在同一事务以来源事件 ID 去重并追加草稿。两个适配器均不生成文件 URL。

OpenMausBot 的 ACP 驱动在用户停止后可以同时报告 `ok: true` 与 `stopReason: "cancelled"`。适配器以明确的取消原因为准。取消后保留部分正文，未完成的工具显示未知，仍待处理的审批过期。普通结束、失败与合成结束分别沿用各自的终态。原生驱动行为见[固定版本的结束事件](https://github.com/milind-soni/OpenMausBot/blob/d74d9cd5d8b6e2c939cdca619ca975f0664f84d6/server/drivers/acp/turn-state.ts)。
