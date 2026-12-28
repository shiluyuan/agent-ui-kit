# 管理下一轮跟进消息

`FollowupQueue` 提供 React 和 Vue 3 两个入口，使用相同的队列控制器。它独立于本轮追加输入、会话事件和审批流。宿主负责入队、调度、授权、持久化和回执。只传快照就能展示只读列表，配置 `submit` 后才显示编辑、排序、撤回、暂停、恢复和发送按钮。

## 创建和挂载

```ts
import {
  createFollowupQueue,
  type FollowupQueueOptions,
  type FollowupQueueSnapshot,
} from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

const initial: FollowupQueueSnapshot = {
  sessionId: "chat-4",
  queueId: "next-turn",
  revision: 6,
  paused: false,
  complete: true,
  items: [
    {
      id: "m-7", text: "补充本周数据", workspaceRef: "sales",
      model: "writer", attachmentScope: "team", batchKey: "writer-standard",
    },
    {
      id: "m-9", text: "最后加一段摘要", workspaceRef: "sales",
      model: "writer", attachmentScope: "team", batchKey: "writer-standard",
    },
  ],
};

export function connectQueue(host: FollowupQueueOptions) {
  return createFollowupQueue(initial, host);
}
```

在会话层创建并持有控制器。多个视图可以共享同一个控制器。React 从 `@shiluyuan/agent-ui-kit/react` 导入组件，在 `AgentUI` 内使用 `<FollowupQueue queue={queue} labels={{ title: "待发送" }} />`。Vue 从 `@shiluyuan/agent-ui-kit/vue` 导入，在相同位置使用 `<FollowupQueue :queue="queue" :labels="{ title: '待发送' }" />`。所有控件、提示和合并原因支持通过 `labels` 翻译。

## 版本和操作

- 每个队列由 `sessionId` 与 `queueId` 唯一确定。切换账号或队列时换用独立控制器。宿主推送新快照时调用 `queue.replace(snapshot)`。旧版本被忽略，队列不匹配会抛错。缺少完整列表时设置 `complete: false`，暂时只读。
- 同一修订号下，部分列表可由完整快照或完整回执补全。两者的 `paused` 必须一致，已展示的每一项都须在完整列表中保留原内容和相对顺序。完整列表到达后，迟到的相符部分列表会被忽略。其余同版本内容冲突会抛错。
- 每次变更都携带完整队列的 `expectedRevision`。例如 `queue.dispatch({ type: "move", itemId: "m-9", toIndex: 0 }, 6)` 把项目移到首位。`dispatch` 返回值仅表示本地是否受理。页面使用宿主确认后的快照。编辑期间其他设备提交变更，旧草稿留在编辑框并禁止保存，取消后重新编辑最新内容。
- `pause` 和 `resume` 控制队列的派发。暂停期间仍可编辑、排序和撤回，已派发的任务由宿主另行管理。不可操作的条目请明确提供 `availability`，例如 `dispatching`、`unconfirmed` 或 `blocked`，并在最新快照中反映解除状态。
- `send` 接受一个消息 ID 或完整且顺序一致的 ID 列表。合并要求相同的工作区、模型、附件授权范围和非空的 `batchKey`。宿主用此键表达相同的代理、模式、工具策略等额外条件。省略键会关闭合并发送。`followupBatchBlock(snapshot)` 可用于解释不可合并的原因。附件只传已授权的资源引用与显示名称。

## 宿主事务和失联恢复

1. 按当前身份验证队列归属。在同一事务内按用户、会话、队列及 `clientRequestId` 查找原回执。相同请求只能返回已有结果。相同键对应不同命令时拒绝处理。服务端需要校验输入并重新检查当前的工作区、模型、资源权限和执行策略。
2. 读取最新的完整队列，再调用 `planFollowupCommand(snapshot, command)`。该函数没有副作用。返回 `conflict` 时回复当前快照，返回 `blocked` 时拒绝命令。`ready` 给出下一版本快照和按队列顺序取出的 `sending` 项。宿主仍需检查版本并原子保存变更、回执以及待派发记录，避免竞态下重复取出。
3. 待派发记录使用固定的幂等键。宿主按受控的合并规则取回原始消息和附件。执行结果未知时先核对下游状态。队列的 `applied` 仅证明队列事务已提交，不证明模型已成功执行。已移出的消息 ID 不能重复使用。
4. `submit` 可直接返回回执，或稍后通过 `queue.settle(receipt)` 交付。回执含 `sessionId`、`queueId`、`clientRequestId` 与 `status`。明确的 `applied`、`conflict`、`rejected` 均附带权威 `snapshot`。只有确定没有受理时才能返回 `rejected`。
5. 提交前持久化 `queue.getSnapshot().pending`，刷新后通过 `unconfirmed` 选项恢复。网络异常、`unconfirmed` 或逾时（默认 30 秒）都保留待核对状态。此时所有变更操作锁定。可配置 `check(key)` 仅读取原回执，或等待有相同标识的权威回执。刷新快照本身不会解除锁定。会话层销毁时调用 `queue.dispose()`，服务端记录继续保留。

本地验证可在 `npm run build` 后执行 `node --test test/followup-queue.test.mjs`。设置 `CHROMIUM_PATH` 后运行 `node test/followup-queue-browser.mjs`，检查两套框架在窄屏中的编辑冲突、暂停、排序、撤回、单发、合并和回执核对。


## 运行中的对话如何接收新消息

宿主在当前执行仍处于 running 时，将新的用户消息作为 `enqueue` 命令提交。默认 `position: "back"` 追加到队尾。用户选择“下一条执行”时使用 `position: "next"`，消息进入当前队列首位，当前模型调用继续运行，完成后由宿主按队列头取出。这个操作不会取消当前执行，也不会直接绕过服务端授权和幂等事务。

React 和 Vue 的队列行支持原生拖动排序。拖动只对 `availability: "ready"` 且没有未确认回执或编辑冲突的行开放，落点转换为带 `expectedRevision` 的 `move` 命令。键盘和无拖动设备继续使用“上移”“下移”“移到队首”按钮，保证可访问降级。宿主确认后的快照才是最终顺序，拖动过程中的本地顺序不会直接持久化。


## 当前执行中的立即插入

普通跟进消息使用 `FollowupQueue`，它们会进入队尾或下一次执行位置。“立即插入本轮”直接补充当前执行的提示上下文，队列顺序保持不变。

宿主应调用 `createPromptInjection`，并把请求映射到 Kernel 的 live prompt injection 能力。请求包含 `runId` 和 `expectedTurnId`，服务端把文本追加到当前执行的提示上下文中。模型自行判断这条信息是修改计划、补充约束、回答追问，还是继续当前计划。该操作不等同于 `steer`，不会由 UI 强制取消当前回合，也不等同于 `cancel`。

`PromptInjectionController` 阻止并发重复提交。将经过宿主授权的 [prompt.injection 回执](contracts/prompt-injection.md)和 `run.status` 交给 `controller.settleEvent(event)`，控制器会核对会话、运行和请求 ID。工作区 `accepted + delivery: deferred` 仍在等投递。引擎确认接收和宿主确认写入分别显示 `accepted` 与 `applied`，都不保证模型采纳。工作区过期回执显示 `expired`。

本地超时或网络失败后保留原始请求，可用同一个 `clientRequestId` 查询并调用 `settle` 核对。收到已提交的 `unconfirmed` 事件后结束本次等待，结果仍为未确认。运行闭合后停止提交。使用 `promptDeliveryMessage(state, "zh")` 可在自定义消息行显示相同状态。
