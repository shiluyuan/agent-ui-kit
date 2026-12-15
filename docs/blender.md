# 接入 Blender Pilot

适配器接收 Blender Pilot 已持久化的 `PilotEvent`。对照版本为 [932e4ed](https://github.com/shiluyuan/blender-pilot/tree/932e4ed1d6eb84c9061927203d088c909d172e4a)。可以沿用原有 Runner、场景队列、文件服务和恢复点权限。

## 在宿主投影

```ts
import { projectBlenderEvent } from "@shiluyuan/agent-ui-kit/adapters/blender";

// 从当前用户有权访问的 Run 获取归属。event 来自该 Run 的持久事件日志。
const drafts = projectBlenderEvent(event, {
  projectId: run.projectId,
  sessionId: run.sessionId,
  runId: run.id,
});
```

处理会话 SSE 时先校验归属，再将 `kind === "event"` 帧的 `data` 传入。事件需满足 `schemaVersion === 1`，`seq` 为正安全整数，项目、会话和运行三个标识均匹配。旧日志如缺少归属字段，宿主必须先从可信的 Run 记录补全。只输入获准公开的正文、计划步骤和文件引用。

按 Run 的 `seq` 顺序投影。宿主在同一事务中为每条草稿分配会话级 `sequence`、稳定事件 ID 和时间，按项目、会话、运行、来源 `seq` 与草稿索引去重。重连沿用已经分配的 UI 事件。保留来源游标，零条草稿的记录也要推进。一个来源事件可生成多条草稿，同一会话里的不同 Run 也可能拥有相同的来源 `seq`。

| Pilot 事件 | 公开投影 |
| --- | --- |
| `run.status`、`work.phase` | 排队、开始、阶段进度与终态。收到 `cancelling` 只显示正在停止，直到 Runner 发出终态 |
| `message.started/delta/completed` | 按 `itemId` 更新正文，完成帧覆盖流式文本 |
| `plan.updated` | 按 `itemId` 或 `turnId` 更新同一张计划卡。保留受阻提示，过滤同次 `work.plan` 的副本 |
| `tool.started`、`scene.receipt`、`tool.completed/failed` | 按 `callId` 显示工具和对象变化数量。失败后保留已发生的改动，缺少回执的工具在关闭时显示未知 |
| `capture.created`、`snapshot.created`、`artifact.created` | 分别生成截图、恢复点和导出文件的 `artifact.saved`，使用独立的资源 ID 和版本 1 |
| `quality.inspection`、`verification`、`work.summary` | 结构检查计数、当时的截图检查结果、最终保存与检查摘要。以 Runner 的最终状态判定本轮结果 |

只投影桥接工具生命周期。原生 `runtime.item.*`、内部诊断和未支持的事件返回空数组。工具参数与输出、文件路径、场景对象名称和原始错误保留在宿主。宿主若同时使用 Agent Kernel，请为重复的工具和消息选定唯一事件来源。Kernel 结束后，Runner 可能还在检查画面、保存文件或等待操作退出。

## 打开预览

截图 ID 形如 `capture:<id>`，恢复点和导出文件分别使用 `snapshot:<id>`、`artifact:<id>`。宿主用受控的资源表将这些标识关联到 Pilot 文件。每次读取都重新校验当前用户、会话、项目与版本。React 的 `renderArtifactPreview` 可展示授权后的截图，`actions.openArtifact` 接收 `sessionId`、`artifactId` 和 `version`。恢复场景仍由宿主单独授权，并遵守 Pilot 的任务互斥与备份规则。

参考 [Runner 工具与收尾逻辑](https://github.com/shiluyuan/blender-pilot/blob/932e4ed1d6eb84c9061927203d088c909d172e4a/apps/runner/jobs.ts)、[会话帧校验](https://github.com/shiluyuan/blender-pilot/blob/932e4ed1d6eb84c9061927203d088c909d172e4a/packages/conversation/protocol.ts) 和 [原生回放](https://github.com/shiluyuan/blender-pilot/blob/932e4ed1d6eb84c9061927203d088c909d172e4a/packages/conversation/timeline.ts)。
