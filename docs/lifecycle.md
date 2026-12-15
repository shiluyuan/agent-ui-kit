# 跨来源事件与重连恢复

宿主在投影前校验来源、会话、Bot、执行权限和数据可见性。先用原生事件身份去重，再在同一事务提交草稿和来源游标。下列投影都不会发起工具调用、批准请求或自动重试。面向旧版严格校验器时，宿主应按协商能力省略新增的可选字段。

## 计划、子任务和运行配置

- `activity.snapshot` 的同一版本可重复投递。内容不同会报版本冲突，旧版本或缺少基线的增量仍需核对。Ekko 的 `explanation` 最长 1,000 字符，React 和 Vue 都按纯文本展示。
- 关闭运行时只推断该运行中仍在排队或执行的计划。运行成功且有步骤、每步都成功、计数无矛盾时，计划显示 `succeeded`。其余成功运行中的未完计划显示 `ended`。失败、取消和中断沿用运行结局。暂停或只知道来源结束时显示 `ended`。步骤和版本保持原值。显式结束的计划、其他运行和独立任务不受影响。
- 检查点记录推断前的状态，恢复时重新应用运行结局。宿主可以在来源结束后补交权威运行结局。新执行内容仍不能追加到已关闭的运行。
- 对同一运行和 `nativeChildId`，`delegation.observed` 的 `attempt` 从 1 起，默认 1。重试要增加此编号，元数据随尝试重置。`revision` 为本次尝试内递增的正整数。开始提供版本后须持续提供。过期尝试和版本不会覆盖最新记录，同一版本内容冲突会报错。子任务结束后，迟到的进度不会重开卡片。父运行结束后子任务仍能独立结束。
- `run.options` 省略某类列表时保留该列表。显式空的 `models` 或 `modes` 在没有新选择时同时清除相应选择 ID。

## Orca 原生工具行

使用 `/adapters/orca` 中的 `projectOrcaRow(block, context)`，或给原有 `projectOrcaTool` 传入 `state`。每次传入本会话最新的完整状态，提交一行后再处理下一行。旧无状态调用仍要求宿主自行关联与去重。

```ts
const drafts = projectOrcaRow(block, {
  state, runId,
  linkedCallId: originalCallId,
  publicDiff: { changeId, patch: approvedPatch, truncated: false },
})
```

上例用于 Orca 把 `apply_patch` 替换成无状态的 `Diff` 行。若原调用 ID 和行 ID 一致，可省略 `linkedCallId`。无权展示文件内容时省略 `publicDiff`。不会读取块内原始输入或自动公开路径。只有确认关联的编辑工具才会停止。普通 `diff.updated` 不改变工具状态。

Diff 证明行已结束，工具结果仍为 `unknown`。后续中断、成功或失败证据由 `orca.native-chat` 扩展单独记录，宿主可通过 `selectOrcaEvidence(state, runId, callId)` 获取，含 `outcome`、`revision` 及获准的 `output`。工具本身只关闭一次，运行关闭后仍可记录证据。同一结果会去重，冲突结果或更名会报错。此扩展默认不新增可见卡片。

## OpenMausBot

`projectMausEvent` 优先识别显式 `stopReason`。只有 `cancelled` 表示取消，`interrupted` 表示中断。两者优先于 `ok`。保留已有正文和未核实的工具状态。

额外投影由宿主通过 `context.observations` 开启。传入已授权的 `botId`、`threadId`、`turnId`、各 Bot 唯一的公开线程别名 `publicThreadId` 和去重后的递增 `revision`。原生事件缺少 Bot 标识时，宿主必须使用已绑定该 Bot 的事件流。身份不匹配的帧会被忽略。

- 子代理映射为委派观察，可传 `childAttempt`。不公开提示词、实时正文和私有结果。
- 权限和提问须另传已授权的 `request`，包含 `kind`（`permission` 或 `question`）及相应的 UI 请求 `data`。解析回执时提供已核对的 `optionId` 或 `answers`。超时生成过期事件。缺少明确选项或答案时不会推测用户选择。
- 线程用量使用会话级累计值。轮次用量使用运行级快照，输入扣除已经单列的缓存读取。费用按上游报告值单独记录，不从上下文占用推算费用。
- 等待、重试、上下文整理、容量、错误标记和工具显示标题使用 `openmausbot.runtime` 扩展。标题仅取宿主显式提供的 `publicToolTitle`。扩展不包含上游错误正文、等待资源或本地路径。等待与重试标记只用于展示。
