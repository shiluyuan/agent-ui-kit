# Loom 任务时间线与当前轮补充

对应 [Loom 4fdc0bc](https://github.com/shiluyuan/loom/tree/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e)。已有 Loom 事件日志的应用可直接使用 `projectLoomEvent`。由 Kernel 驱动的新运行也可从 `projectKernelEvent` 读取原生消息阶段和交付回执。同一事实只选一个发布来源。

## 后端控制器

Loom 的 [Messages.pump](https://github.com/shiluyuan/loom/blob/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e/packages/core/src/tasks/messages.ts) 把正常返回的控制回调记作已送达。Kernel 的 `steerAndWait` 在执行端拒绝时也会正常返回。因此，宿主应在收到并保存 `run.input_accepted` 后为该运行注册以下回调。

```ts
import { createLoomSteerControl } from "@shiluyuan/agent-ui-kit/adapters/loom";

input.registerControl?.(
  createLoomSteerControl(nativeTurnId, worker.steerAndWait),
);
```

该函数在服务端使用。它把 Loom 的 `(id, content)` 转成 `(nativeTurnId, content, id)`，保留原消息标识和正文。运行结束时由宿主释放控制器。

| Kernel 结果 | 控制器行为 | Loom 队列状态 |
| --- | --- | --- |
| `accepted` | 正常返回 | `accepted` |
| `rejected` | 抛出带 `rejected: true` 的错误 | `failed` |
| `unconfirmed`、等待异常、缺少终态 | 抛出不含底层错误详情的普通错误 | `unconfirmed` |

控制器不自行重试。首次提交与重试均使用同一个 `clientRequestId`，由 Loom 在入队事务中去重。遇到未确认结果时，宿主继续消费迟到的 Kernel 事实，并按原组织、运行、消息标识调用 `Messages.receipt` 核对结果。勿把客户端等待超时发布成终态。应在控制器内等待回执，让 `commitEvent` 持续保存后续事实。

## 读取与投影

从已授权的 [任务事件页或 SSE 流](https://github.com/shiluyuan/loom/blob/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e/apps/api/src/modules/events/routes.ts) 读到单条事件后，在服务端投影。下例中的 `binding` 来自宿主已核对的运行记录，`steer` 是查到的当前轮补充请求，没有对应请求时省略。

```ts
import { projectLoomEvent } from "@shiluyuan/agent-ui-kit/adapters/loom";

const drafts = projectLoomEvent(row, {
  organizationId: binding.organizationId,
  taskId: binding.taskId,
  runId: binding.runId,
  steer, // { clientRequestId, nativeTurnId } 或 undefined
  planTitle: "执行计划",
});
```

适配器兼容 REST、SSE 的 `run_id` 和 `Tasks.emit` 的 `runId`。来源字段与绑定冲突时返回空数组。REST 页省略组织和任务，宿主须核对请求路径、访问权和运行归属。Loom 的 `sequence` 是可跳号的来源游标，单页最多 500 条记录。按来源 ID 去重后再投影，在同一事务中按 `(来源 ID, 草稿下标)` 分配稳定公共事件 ID 和会话序号，保存消费位置。零条草稿时也要推进来源游标。重连使用已提交的 `after` 或 `Last-Event-ID`。

| Loom 来源 | 时间线效果 |
| --- | --- |
| `run.started`、`runtime.capabilities` | 展示运行与明确启用的能力。操作还需宿主授权。 |
| `message.delta`、`run.completed` | 同一运行的增量合成一条助手消息。最终 `output` 替换流式文本，再发布运行成功。业务任务仍可等待子任务或审核。原生 Loom 增量没有条目标识和阶段，无法恢复独立的说明消息。 |
| `run.failed`、`run.cancelled` | 保留已收到的部分正文，隐藏底层错误详情。 |
| `message.accepted`、`message.failed` | 只有与已登记的 `steer.clientRequestId` 一致时才发布 `input.receipt`。首轮输入和排入下一轮的消息由宿主队列展示。 |
| `native.child`、`plan.updated` | 使用来源序号更新子任务和计划。仅在提供 `planTitle` 并允许公开步骤时展示计划。 |
| `tool.started`、`tool.completed` | 沿用 `projectLoomTool` 及公开摘要规则。按单次调用传入已筛选的 `publicInput` 和 `publicOutput`。不重复展示 Codex 的用户消息、计划或协作条目。 |

原生权限请求的 `interaction.resolved` 只携带请求 ID，允许和拒绝都可能产生这条回执。宿主须从已授权的交互记录中核对具体决定，适配器不会凭回执生成审批结果。收到 `task.cancel_requested` 后继续读取运行事件。只有 `run.cancelled` 才确认本次运行已取消，回放时仍在等待的审批会随运行关闭而失效。

产物仍使用授权后的 `projectLoomArtifact` 和按版本打开的 `openArtifact`。未映射的事件保留在 Loom，原生会话标识、子任务摘要、文件补丁与工具原文不会自动公开。

## 前端与复验

React 与 Vue 可使用 `Conversation` 的 `display.inputReceipts = "summary"` 显示回执。仅在该运行允许当前轮补充时启用 `Composer` 的 `capabilities.steer`，同时提供 `steerTarget = { runId, expectedTurnId }` 和 `actions.steer`。服务端应在入队时核对目标运行和轮次，防止旧界面的补充误入新一轮。Loom 原生消息接口只接收 `{ id, content, mode }`，其中 `mode` 为 `steer` 或 `next`。仅传这三个字段无法校验客户端的预期轮次。

在仓库根目录执行 `npm run build && node --test test/loom-events.test.mjs test/host-cards.test.mjs test/product-adapter-recovery.test.mjs`。原生 HTML 预览的浏览器测试见[宿主场景](host-scenarios.md#用原宿主复验浏览器)。
