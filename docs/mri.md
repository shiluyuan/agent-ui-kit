# MRI Data Agent 对话与研究任务

适用于 [MRI 042a387](https://github.com/shiluyuan/mri-data-agent/tree/042a38762c0c6357b369c0dcb2852fc16dc9b0a0)。宿主保留项目授权、会话选择、任务操作与文件预览。UI Kit 将获准展示的记录转换成公共事件草稿，再由宿主分配事件 ID、会话内序号和时间。

## 接入一轮对话

在服务端确认当前用户能访问项目、会话和本轮内容后，每轮创建一个转换函数。以下示例的 `rows` 来自按原生 ID 升序排列的单轮历史或续传批次。

```ts
import { createMriTurnAdapter } from "@shiluyuan/agent-ui-kit/adapters/mri";

const convert = createMriTurnAdapter({ projectId, sessionId, turnId, runId });
const drafts = rows.flatMap(convert);
// 同一轮后续的每一批记录继续使用 convert。
```

| MRI 记录 | UI Kit 处理 |
| --- | --- |
| `turn.user`、`turn.started` | 在当前 Run 内用 `mri:user` 标识用户问题。先排队，收到开始记录后转为运行中。 |
| `assistant.delta`、`assistant.message`、旧版 `turn.delta` | 追加增量，允许快照修订。过程文字和最终答复分开展示。 |
| `turn.done` | 按已提交的 `text` 定稿。固定计算即使只产生这一条答复记录，也能显示结果。已有同一答复时保留原消息。 |
| `turn.failed`、`turn.idle` | 区分取消、超时中断和失败。保留已经公开的片段。空闲通知只用于释放宿主的忙碌状态。 |
| `agent.plan` | 以原生事件 ID 为版本更新同一计划。步骤完成后才显示完成。 |
| `reasoning.*` | 只选择标为 `summary` 的公开摘要，过滤 `provider-visible` 和私有内容。 |
| `tool.*` | 关联 `runtimeCall` 与执行回执的 `call`。当模型和执行端使用不同的工具名称时，同一卡片保留首次公开的名称。重启后只带 `call` 的失败回执仍能关闭原工具卡。 |
| `artifact.published` | 另查档案中的项目、会话与轮次。文档初始版本为 1，其他可修订类型由宿主提供已可读取的 `artifactVersion`。 |

宿主先审查问题、答案、工具名称、进度、模型名和计划是否可公开。仅在整轮的参数、标准输出、结果及工具报错都获准展示时才开启 `includeToolDetails`。原有 `projectMriEvent` 保留单条事件的映射方式。整轮转换、单条转换和 Kernel 投影对同一事实只使用一种，避免重复写入。

## 侧栏与重连

1. 用 [MRI 会话控制器](https://github.com/shiluyuan/mri-data-agent/blob/042a38762c0c6357b369c0dcb2852fc16dc9b0a0/web/features/chat/useConversations.ts) 获取目录、当前选择和会话活跃状态。切换项目或会话时，停止旧订阅并切换主对话的状态。保留 MRI 的文件夹、搜索和最近提问。
2. [会话 API](https://github.com/shiluyuan/mri-data-agent/blob/042a38762c0c6357b369c0dcb2852fc16dc9b0a0/server/chat/routes.ts) 通过 `/chats/:id?window=40` 读取最近 40 轮，使用 `before` 取更早的整轮。将每条记录路由到相应的轮次实例。已加载的实时轮次优先，向前翻页时保持实时游标。
3. 从快照的 `cursor` 继续订阅 `/chats/:id/events?after=…`。原生 SSE 的 ID 可以跳号。记录省略 `session` 时只使用已按会话鉴权的来源。转换函数忽略重叠批次，项目档案和会话各自维护游标。
4. 一条来源记录可能产生零条或多条草稿。把来源游标、去重键和草稿原子提交。公共日志单独分配 `sequence`。提交失败、进程重启或来源顺序失真时，丢弃原实例，按已提交的完整轮次历史恢复转换状态。恢复时仅补入尚未记录的新事件。浏览器从[公共事件日志](protocol.md)恢复，无需再次执行任务。

## 研究任务

请读取 [ResearchTask 快照](https://github.com/shiluyuan/mri-data-agent/blob/042a38762c0c6357b369c0dcb2852fc16dc9b0a0/server/tasks/service.ts)。一次任务能跨越多轮，对话的成功结束与任务等待用户补充可以同时发生。宿主确认任务与原始 Run 或消息的关联，首次传入 `originRunId` 或 `originMessageId`。在原问题下展示时可以同时传两者。

```ts
import { projectMriTask } from "@shiluyuan/agent-ui-kit/adapters/mri";

const first = projectMriTask(task, {
  projectId, sessionId, revision: 1,
  originRunId: runId, originMessageId: "mri:user",
});
const next = projectMriTask(updatedTask, {
  projectId, sessionId, revision: 2, linked: true,
});
```

MRI 的 `revision` 在继续任务时才递增。同一轮的运行、等待补充和结束可能拥有相同的原生版本。请为每个任务的每次已确认变更分配递增的公共版本，重复快照由宿主去重。任务投影仅包含标题、状态和关联信息。回答当前问题或请求取消仍由宿主调用 `/tasks/:id/actions`。若收到 409，重新读取任务并核对问题 ID。

## 复验

在安装依赖并构建完成的 UI Kit 源码目录中，以 Node 24 运行以下命令。

```sh
node --test test/mri-events.test.mjs test/host-cards.test.mjs test/product-adapter-recovery.test.mjs
MRI_REPO=/path/to/mri-data-agent node test/mri-native.mjs
MRI_REPO=/path/to/mri-data-agent KERNEL_REPO=/path/to/agent-kernel \
  node test/mri-native.mjs
```

第二条命令加载 MRI 的 Codex 和 Claude 处理器、会话归约器及 AG-UI 导出函数，检查公开摘要、计划、重叠续传和管线答复。第三条命令还需已构建的 Linux Kernel，默认读取 `target/release/agent-kernel`，可用 `KERNEL_BIN` 指定其他路径。它将同一组合成通知经本地 Codex 协议交给真实 worker，核对公开摘要、计划步骤和最终答复。以上命令无需模型凭据或外部数据库。原生归档和文件预览另见[宿主验收](host-scenarios.md)。
