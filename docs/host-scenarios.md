# 同一套组件接入不同 Agent 应用

宿主为公共事件提供可重放的顺序，并在会话内使用稳定的运行、消息和任务标识。应用可以按场景启用事件族、替换渲染器，并在组件作用域内覆盖字体、字号、颜色和间距。

## Ark 的聊天与后台任务

累计全文更新应按消息快照处理，增量文本按追加处理。同一消息的最终内容具有权威性。任务卡使用业务任务 ID，绑定最初接单的消息。任务事件的投影版本随每一次可见状态变化递增，提示词的请求版本和执行版本可以独立变化。这样，同一条需求创建的两个任务可以分别等待输入、取消或完成。

## Loom 的运行时间线

宿主可分别展示运行中的说明文字、最终答复以及子 Agent 状态。追加输入的交付状态依据引擎回执更新。前端使用宿主分配的会话游标重连，恢复后继续在原任务卡上展示更新。长对话可由宿主提供检查点，并按需限制初始渲染的消息数。

## 无文本的失败

运行在产生首段文本前停止时，默认会话视图也应显示结果。投影层只向用户展示经过筛选的诊断信息，默认文案可由接入方替换。检查点恢复和完整重放应得到相同的运行状态与可见内容。

## 接入契约

| 来源 | 公共事件或参数 | 接入要点 |
| --- | --- | --- |
| Ark 累计消息 | `message.snapshot` | 传 `messageId, role, text`。允许覆盖或缩短草稿，最后用 `message.completed` 保存权威正文。 |
| Ark 两个 Bot | `run.started.agentId` | Bot 与执行分别有稳定 ID。同一群聊的会话级用户消息可以作为多个任务的共同来源。 |
| 接单与进度 | `task.linked`、`task.updated` | 对话中接单可同时提供 `originRunId` 与 `originMessageId`。从任务 API 或调度器直接接单时可只提供会话级接单消息 `originMessageId`。更新传会话级 `runId: null`。用宿主事件顺序作为 `revision`，另传 `requestedRevision` 和 `appliedRevision`。状态包含 `waiting_input`、`cancelling`。 |
| 任务操作 | `capabilities.openTask`、`actions.openTask` | 参数是 `sessionId, taskId`。宿主负责导航、权限及任务详情。 |
| Loom 消息与子 Agent | `phase`、`delegation.observed` | 消息可携带 `commentary` 或 `final_answer`。子 Agent 使用原生子标识，仅在宿主确有独立运行时才创建子 Run。 |
| 当前轮追加输入 | `Composer.steerTarget`、`actions.steer`、`input.receipt` | 传 `runId, expectedTurnId`，启用 `capabilities.steer`。宿主使用控件传来的 `clientRequestId`。设置 `display.inputReceipts="summary"` 显示最终交付结果。 |
| 无正文的失败 | `run.diagnostic`、`run.status` | Kernel 投影仅发布识别的诊断代码。失败或中断时有可本地化的提示。宿主可以在自己的 `run.status.error` 中提供经授权的公开文案。 |

## 检查点和长记录

```ts
const snapshot = { checkpoint: createCheckpoint(state), cursor };
const source = httpEventSource({ initialSnapshot: true, page, snapshot: snapshotUrl, stream });
```

服务端在相同的事务视图内生成检查点与游标。客户端可用 `restoreCheckpoint(sessionId, checkpoint)` 恢复，也可交给 `useConversation`。恢复保留所有实体的最终投影、未完成的交互和最多 256 个近期事件的去重记录，检查点内去重数据上限为 256 KiB。遇到这个窗口之前的未知事件会请求重新同步。旧宿主使用的 `{events,cursor}` 快照仍可使用。给 `Conversation` 传入 `pageSize={40}` 可分批显示历史行，同一条消息下的任务卡一起显示。

[Ark 事件映射示例](../examples/ark-events.mjs)覆盖累计输出、接单、进度和命令生效。[SQLite 宿主示例](../examples/sqlite-host.mjs)按 execution、epoch 与原生顺序去重，在同一事务保存原生事实和会话投影，也演示宿主工具的业务写入、任务卡与回执如何一起提交。跨外部服务的副作用需要目标服务支持幂等键与结果查询。

## 终态与长会话恢复

以 Ark outbox 作为正文来源时，用宿主的 runId 关联本次输入和 Bot。宿主在投影 `run.ended` 时可提供同一轮已确认的 `runOutcome`（succeeded、failed、cancelled 或 interrupted）。旧版 Ark 只报告结束，UI 将其记为中性终态 `ended`，可由稍后到达的确切终态补全。终态按 Bot 的运行分别结算。使用新增状态的宿主应先升级消费端。

实时订阅和从检查点恢复采用同一去重窗口，最多 256 条且规范化 JSON 合计最多 256 KiB。窗口内重传须内容一致。遇到无法核实的旧事件，从宿主检查点重同步。窗口只限制事件指纹，当前可见消息、任务和产物仍由会话状态保留。SQLite 示例按会话缓存检查点，刷新时只读取检查点之后的事件。

## Vue 群聊与审批

Vue 3 宿主通过包的 `/vue` 入口订阅同一份会话状态，通过 `/core` 复用事件协议、游标和检查点。SSR 首屏只准备初始状态，挂载后订阅，切换会话或卸载时释放旧连接。审批回传包含 sessionId、runId、requestId、optionId 和 clientRequestId。宿主校验会话和请求归属后，将操作路由到对应 worker。不同 worker 可以同时使用相同的原生 requestId。

验收用一个群聊同时启动两个 worker，批准一个并保持另一个待决。刷新后单独拒绝第二个，核对各自结果和工作流的后续步骤。工作流推进由宿主依据持久化结果触发，Vue 组件依据已确认事件展示状态。

## 登录变化与重连

分页、快照和 SSE 都识别 HTTP 401、403 和 410。401 将连接置为 authentication-required，403 为 forbidden，两者均暂停自动订阅。宿主完成同一账号的重新登录或权限更新后，可调用当前 LiveState 的 resume() 从最后接收的游标继续；切换账号应销毁原订阅并清空该账号的会话状态。可选的 httpEventSource 第三个参数 onUnauthorized 允许宿主异步刷新登录，返回 true 后自动再试一次，同一适配器上重叠的刷新请求共享一次调用。410 重新读取检查点。临时错误使用带随机抖动的指数退避，默认上限 30 秒。取消订阅会中止在途 HTTP 和流读取。

### Ark 双任务验收

`test/ark-jobs.mjs` 通过 Ark 的 Fastify 接口并发提交两个任务，由 Ark 调度器分别交给两个 Kernel worker。重新打开页面后，从 UI 完成剩余任务的审批，并核对 Ark 产物正文、交付数量、两张任务卡及两个原生进程的清理结果。需要安装依赖的 Ark 源码、编译好的 Kernel 和 Chromium。本轮验证使用 Ark 提交 `8c6270da893bc5e2ad6fcf11812217fc1f47631b`。

```sh
npm ci && npm run build
ARK_REPO=/path/to/ark KERNEL_REPO=/path/to/agent-kernel CHROMIUM_PATH=/path/to/chromium \
  node --import /path/to/ark/node_modules/tsx/dist/loader.mjs test/ark-jobs.mjs
```

提供 `KERNEL_E2E_CONFIG`（含 Codex 的 project 工作区及 default 策略）和 `KERNEL_MODEL` 时，第二个任务改为通过 Codex 请求真实模型，验收核对随机算式的答案与 Ark 保存的产物正文。审批路径使用可重复的 ACP 对端单独验证。宿主只向有权查看该会话的用户投影 `artifact.version.ready`，卡片根据已提交的产物 ID 和版本展示。

## Vue 的思考、工具和产物

从 `@shiluyuan/agent-ui-kit/vue` 导入 `ReasoningCard`、`ToolCallCard`、`ArtifactCard`，按 `entry.kind` 选择组件，列表使用 `entry.key` 作为 key。订阅、去重、终态和刷新恢复沿用 `useConversation`。在 `AgentUI` 上设置 `display`、`labels` 和 `tokens` 可以统一调整一个应用，也可以给单张卡传 `mode`。简洁聊天可以隐藏过程，工作台可以展开工具或替换其输出。

```vue
<AgentUI :display="{ reasoning: 'collapsed', tools: 'summary', artifacts: 'card' }"
         :labels="{ summary: '思考摘要', output: '工具结果', artifact: '查看产物' }"
         :tokens="{ fontSizeBody: 14, borderRadius: 4 }">
  <template v-for="entry in live.state.entries.values()" :key="entry.key">
    <ReasoningCard v-if="entry.kind === 'reasoning'" :entry="entry" />
    <ToolCallCard v-else-if="entry.kind === 'tool'" :entry="entry">
      <template #output="{ entry: tool }"><MyToolResult :value="tool.output" /></template>
    </ToolCallCard>
    <ArtifactCard v-else-if="entry.kind === 'artifact'" :entry="entry"
                  :session-id="live.state.sessionId" :open-artifact="openArtifact" />
  </template>
</AgentUI>
```

`openArtifact({sessionId,artifactId,version})` 由宿主提供。Loom 可以据此读取指定版本的原文件。MRI 的文档档案有独立 ID、文件清单和校验值，一份新交付获得新的档案 ID。宿主按当前项目、会话与清单选择已登记的文件。未提供打开动作时，卡片仍显示产物名称、类型和版本。

### 用原宿主复验浏览器

在已安装依赖的 UI Kit 根目录构建，再运行以下命令。Loom 使用其 PGlite、版本存储、Fastify 产物路由和原生 HTMLViewer。MRI 使用其 PostgreSQL Store、write_artifact、产物路由和原生 ArtifactWorkspace。MRI_TEST_DATABASE_URL 应指向可创建 schema 的测试库，脚本仅创建和清理本次随机命名的 schema。两个脚本均使用临时文件目录。

```sh
npm ci && npm run build
export CHROMIUM_PATH=/path/to/chromium
LOOM_REPO=/path/to/loom node --import /path/to/loom/node_modules/tsx/dist/loader.mjs test/host-cards/native.mjs loom
MRI_REPO=/path/to/mri-data-agent MRI_TEST_DATABASE_URL="$TEST_POSTGRES_URL" \
  node --import /path/to/loom/node_modules/tsx/dist/loader.mjs test/host-cards/native.mjs mri
```

宿主源码和依赖需来自同一版本。复验提交为 [Loom 4fdc0bc](https://github.com/shiluyuan/loom/commit/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e) 和 [MRI 042a387](https://github.com/shiluyuan/mri-data-agent/commit/042a38762c0c6357b369c0dcb2852fc16dc9b0a0)。为 Loom 配置 Codex 及 `LOOM_LIVE_MODEL` 后（默认使用其 node_modules 中的 Codex，也可传 `CODEX_BIN`），第二版 HTML 由真实模型生成，测试会从原生预览读取随机标识。无模型凭据时使用确定性内容。MRI 的校准 SVG 仅用于比对尺寸和哈希。

## 四个宿主的云端联调

本次使用 Kernel 0.6.1、UI Kit 0.12.0 的公共组件，以及四个业务仓库固定提交的原生模块。模型请求由隔离的测试工作区发起。下表描述每条用例实际经过的边界。

| 宿主 | 场景与验收 |
| --- | --- |
| [Loom](https://github.com/shiluyuan/loom/commit/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e) | 原生 Codex 适配器调用 gpt-5.6-luna 生成第二版 HTML。Loom 归档层保留同一产物的两个版本。Vue 卡片刷新后可在原 React 预览器打开指定版本，正文包含各自的随机标记。分别使用 Loom 现有运行时和 Kernel 的 Codex 运行时复验同一归档与预览流程。 |
| [Ark](https://github.com/shiluyuan/ark-ai/commit/8c6270da893bc5e2ad6fcf11812217fc1f47631b) | 将 Kernel 绑定到 Ark 的测试宿主。原生 HTTP 路由接两个后台任务，取消一个，另一个通过真实 Codex 与 gpt-5.6-luna 完成随机算术并交付一次。检查 PGlite、刷新后卡片状态与两次进程清理回执。 |
| [MRI Data Agent](https://github.com/shiluyuan/mri-data-agent/commit/042a38762c0c6357b369c0dcb2852fc16dc9b0a0) | Codex 与 gpt-5.6-luna 分两次经 Kernel 回调调用宿主的 write_artifact，在临时 PostgreSQL 和磁盘中写入两个校准 SVG。刷新 Vue 卡片，在原生 React ArtifactWorkspace 检查档案 ID、图像宽度和下载字节哈希。公开摘要流采用受控输入。该用例覆盖归档与预览；FastSurfer 分割和影像分析另行验收。 |
| [Tower](https://github.com/shiluyuan/tower/commit/a7d93d23f1c36fe06cd00672266fd5e5374bc5fc) | 将同一轮真实 Codex 的通知交给 Tower 原生 normalizer 和 ChatReducer 比对正文，Kernel、SQLite、SSE、React 一侧核对刷新后的答案。另将 17 条原仓库录制帧分别交给 Tower 与 Rust worker，比较最终正文与工具 ID，检查计划、公开摘要、终端、文件 diff、MCP、搜索与用量。Tower 每个文件有子卡，UI Kit 把 diff 绑定到工具调用。 |

四个应用在测试环境使用原生模块和接入夹具。本节历史用例走 Tower 的 Codex app-server 通知。新的 [Tower WebSocket 适配器](tower.md) 已覆盖业务帧转换，PTY、配额和组织权限仍由 Tower 负责。生产数据库、实际用户和项目流量均不参与此测试。

```sh
# 在 UI Kit 根目录构建后执行。业务源码和各自依赖需与上表提交匹配。
export KERNEL_REPO=/path/to/agent-kernel KERNEL_BIN=/path/to/agent-kernel-binary
export TOWER_REPO=/path/to/tower LOOM_REPO=/path/to/loom MRI_REPO=/path/to/mri-data-agent ARK_REPO=/path/to/ark-ai
export CHROMIUM_PATH=/path/to/chromium
node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/tower-interop.mjs
# 可选 TOWER_CODEX_TRACE 为一次受控运行的 app-server 通知 JSONL，TOWER_EXPECT_TEXT 为预期正文。
export KERNEL_MODEL=gpt-5.6-luna KERNEL_E2E_CONFIG=/path/to/test-kernel.json
node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/ark-jobs.mjs
MRI_TEST_DATABASE_URL="$TEST_POSTGRES_URL" node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/host-cards/native.mjs mri
LOOM_LIVE_MODEL="$KERNEL_MODEL" node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/host-cards/native.mjs loom
LOOM_KERNEL_MODEL="$KERNEL_MODEL" node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/host-cards/native.mjs loom
```

Loom 的 Codex CLI 根据 Loom 宿主的模型配置访问提供方。MRI 和 Ark 的真实模型用例从 KERNEL_E2E_CONFIG 读取已配置好的 Codex 后端。凭据由测试环境注入。
