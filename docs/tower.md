# Tower 业务事件接入

`@shiluyuan/agent-ui-kit/adapters/tower` 接收 Tower 的 `WsServerMsg`，返回可写入公共事件日志的 `DraftEvent[]`。接入点在完成会话鉴权后、分发公共事件前。Tower 的会话管理、权限判定、PTY、计费和原生历史恢复仍由宿主负责。

对应 [Tower a7d93d2 的 WebSocket 契约](https://github.com/shiluyuan/tower/blob/a7d93d23f1c36fe06cd00672266fd5e5374bc5fc/packages/shared/src/api.ts#L104-L145) 和 [原生事件定义](https://github.com/shiluyuan/tower/blob/a7d93d23f1c36fe06cd00672266fd5e5374bc5fc/packages/shared/src/events.ts)。原始 Codex 通知应先经 Tower normalizer，或走 Kernel 的事实流。同一轮只选一个来源写公共日志。

## 处理一帧

`agent_event` 只携带会话 ID。宿主在创建一轮运行时写入 `run.started`，由已确认的轮次关系提供 `runId`。逐帧使用上一次提交后的完整 `ConversationState`，包括恢复后的检查点。适配器在本轮保留 `tower:text:` 消息 ID 前缀、`tower:summary:` 摘要 ID 前缀及 `tower:plan`、`tower:usage` 两个条目 ID。

```ts
import { projectTowerEvent } from "@shiluyuan/agent-ui-kit/adapters/tower";

// msg、state、runId 和 after 从宿主当前会话事务取得。
const drafts = projectTowerEvent(msg, {
  sessionId: state.sessionId,
  runId,
  state,
  after,
});
```

- **进程内 Bus** 传入 `msg`，省略 `after`。宿主负责上游去重。使用事件日志分配的 ID 和序号封装草稿，按返回顺序一次写入。
- **WebSocket** 的 `after` 是该会话上次提交的原生 `{epoch, seq}`。按照 [SessionReplay](https://github.com/shiluyuan/tower/blob/a7d93d23f1c36fe06cd00672266fd5e5374bc5fc/packages/server/src/ws/replay.ts) 的约定，同一 epoch 的旧帧返回空数组。将连续新帧的游标与草稿原子提交。即使本帧没有公开内容也要推进原生游标。先核对会话归属，跳过其他会话和旧帧，防止游标回退。一个源帧可产生零到多个草稿，公共序号由宿主单独分配。
- **重连** 时先处理补发帧，再核对 `session_sync`。首次接入缺少基线、epoch 改变、序号跳跃或 `historyRequired` 为真时，适配器抛出 `ResyncRequired`。宿主读取原生历史并确定与之对应的游标后再继续。由宿主核对 `pending` 中仍有效的交互，避免将旧请求作为新授权重放。
- **轮次收尾** 由宿主按真实结果写 `run.status`。Tower 在失败、中断或仍有排队任务时也会发送 `idle`。适配器不会据此推断成功。`error` 仅写入通用诊断码，原始报错留在宿主。

## 展示与授权

宿主应先确认当前会话允许公开正文、计划步骤、工具名称和 ID，以及用量。其他内容通过本帧上下文逐项传入已审核的替代值。不要跨帧复用上一次的公开字段。

| Tower 事件 | 公共投影 |
| --- | --- |
| `text_delta`、`text` | 增量追加，完整正文覆盖同一流式块。相邻已完成块各保留一个消息 ID。 |
| `thinking_delta`、`thinking` | 原生思考内容始终过滤。只有 `thinking` 终帧可通过 `publicSummary` 写入公开摘要。 |
| `tool_use`、`tool_result` | 保留工具名称、调用 ID、成功、失败或拒绝状态。分文件调用保留 `#0` 等后缀。子代理内部调用与没有对应开始帧的结果不在主时间线展示。`publicInput`、`publicOutput` 可分别补充参数与结果。 |
| `tool_progress`、结果补帧 | 运行中的命令可用 `publicTerminalDelta` 补充终端增量。文件进度、原始路径和补丁均默认过滤。以 `tool_result` 上的 `publicDiff` 提交审核后的补丁，绑定同一调用。轮次关闭前可补交细节。 |
| `plan`、`usage`、`context_reset` | 同一轮更新计划与用量快照。普通用量帧中的零沿用已有值，明确的压缩事件清零用量并保留上下文容量。 |
| `permission` | 宿主提供足以判断操作内容和影响的 `publicApprovalTitle` 时显示 `once` 与 `deny`。只有宿主确认支持并明确传入 `alwaysScope` 的 `session` 或 `persistent` 时显示 `always`。原始命令和原因不进入公共日志。 |

权限操作由宿主重新检查会话、待处理请求和选项后，调用 Tower 的 `POST /api/sessions/{sessionId}/permissions/{requestId}`，请求体为 `{decision: optionId}`。收到确认后再提交 `approval.resolved`。失效的请求使用 `approval.expired`。不要根据工具执行结果推断用户的授权决定。

## 复验

在安装依赖并构建完毕的 UI Kit 根目录运行。原生用例需要对应提交的 Tower 源码、其依赖和支持 TypeScript 参数属性的加载器。下例使用 Node 24。

```sh
node --test test/tower.test.mjs
TOWER_REPO=/path/to/tower node --experimental-transform-types --test test/tower.test.mjs
TOWER_REPO=/path/to/tower KERNEL_REPO=/path/to/agent-kernel \
  node --experimental-transform-types test/tower-interop.mjs
```

第一条测试覆盖投影、隐私、游标断档、跨会话、检查点和 React 静态渲染。第二条额外运行 Tower 的 `CodexAppServerNormalizer`、`Bus`、`SessionReplay` 和 `ChatReducer`，对照仓库录制的正文和工具。第三条另需已构建的 Kernel worker，使用同一组录制帧比对 Rust 运行时与 SQLite 回放。上述用例不依赖真实模型、生产账户或线上数据库。
