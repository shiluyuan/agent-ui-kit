# 分组会话与可靠发送

一个人可以在周报、工单和开发任务之间切换。切换会话时，工作台保留每个会话自己的草稿。切换主对话与侧栏时，两种布局使用同一个控制器。网络中断时可以核对发送、排队或审批的结果。

本模块在 TypeScript 的 `/core` 中实现，React 和 Vue 使用相同的控制器。可直接连接 Agent Kernel 的 Host 工作区服务。已有单会话页面继续使用 [useConversation](integration.md)，已有事件源和 [AccountInbox](account-inbox.md) 也可以独立使用。

## 运行示例

参见 [本机示例](../examples/workspace/sessions/) 的 React、Vue 和服务端代码。示例使用本机身份和测试数据。在产品里，登录校验、工作空间归属、成员权限、可用模型和文件版本都由服务端确认。每次读取和执行操作时都要复核权限。

## 第一步，绑定已授权空间

```ts
import {
  createConversationWorkspace, createWorkspaceHttpClient,
  type WorkspaceScope,
} from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

export async function openWorkspace(scope: WorkspaceScope) {
  const host = createWorkspaceHttpClient("/workspace");
  const workspace = createConversationWorkspace({ ...scope, host, windowSize: 10 });
  if (await workspace.refresh()) {
    const first = workspace.getSnapshot().sessions[0];
    if (first) await workspace.select(first.sessionId);
    else await workspace.newSession();
  }
  return workspace;
}
```

- `scope` 包含服务端确认的 `accountId`、`workspaceId` 和不含凭据的登录代次 `authEpoch`。同一会话 ID 可出现在两个账号或空间中。每个授权范围单独创建实例。不要把账号或工作区身份拼进请求体。
- `createWorkspaceHttpClient(baseURL, fetchImpl)` 调用固定的 `POST /workspace/<方法名>`，使用同源身份和 JSON，请求不缓存、不自动重发。需要 CSRF 头等附加校验时，传入产品自己的 `fetchImpl`。也可以直接注入 `ConversationWorkspaceHost`，每个方法接收 `(input, signal)`，返回 Promise。失败时保留数字 `status` 和服务端公开的 `code`。
- 调用 `workspace.sync()` 拉取目录变更、核对在途控制和当前会话的排队请求、更新完整待办。活动会话同步当前窗口。可用已有通知、网络恢复、重新聚焦或可见时的轮询触发。等本次同步返回后再安排下一次。展示组件不会自行创建后台定时器。
- 退出、换人或授权范围变化时，先停止外部轮询并调用 `workspace.dispose()`，清理宿主侧缓存，再用新身份创建实例。401、403 也会关闭当前实例并调用 `onDenied`。分组筛选引起的列表移除不代表撤权。服务端需要将权限变更通知宿主，不能依赖目录筛选推断权限。
- 服务端没开放某类操作时，从自定义 Host 中省略对应方法。已有会话还可以用 `describeSession` 声明当前执行可用的发送、补充、排队、取消和分享能力。停止订阅只结束观察。

## 第二步，组合页面

React 页面可将 `SessionNavigator` 放在左侧，将输入区放在底部。实例由父页面创建及销毁，重绘时保持引用不变。

```tsx
import type { ConversationWorkspace } from "@shiluyuan/agent-ui-kit/core";
import {
  AgentUI, SessionNavigator, QuestionNavigator, AccountInbox,
  TurnHistory, WorkspaceComposer, AnswerSharePreview,
} from "@shiluyuan/agent-ui-kit/react";

export function Workbench({workspace}: {workspace: ConversationWorkspace}) {
  return <AgentUI density="compact">
    <SessionNavigator workspace={workspace} />
    <AccountInbox inbox={workspace.inbox} />
    <QuestionNavigator workspace={workspace} />
    <TurnHistory workspace={workspace} />
    <AnswerSharePreview workspace={workspace} />
    <WorkspaceComposer workspace={workspace} />
  </AgentUI>;
}
```

Vue 3 页面使用相同的属性。要读当前状态，可以在 React 中调用 `useConversationWorkspace(workspace)`，或在 Vue 中调用 `useConversationWorkspace(() => props.workspace)` 获取浅引用。

```vue
<script setup lang="ts">
import type { ConversationWorkspace } from "@shiluyuan/agent-ui-kit/core";
import {
  AgentUI, SessionNavigator, QuestionNavigator, AccountInbox,
  TurnHistory, WorkspaceComposer, AnswerSharePreview,
} from "@shiluyuan/agent-ui-kit/vue";
const props = defineProps<{workspace: ConversationWorkspace}>();
</script>

<template>
  <AgentUI density="compact">
    <SessionNavigator :workspace="props.workspace" />
    <AccountInbox :inbox="props.workspace.inbox" />
    <QuestionNavigator :workspace="props.workspace" />
    <TurnHistory :workspace="props.workspace" />
    <AnswerSharePreview :workspace="props.workspace" />
    <WorkspaceComposer :workspace="props.workspace" />
  </AgentUI>
</template>
```

嵌入 360–420 px 侧栏时可将目录放到折叠区，复用 [AgentPanel](agent-panel.md)。滚动容器由产品决定。将滚动位置交给 `rememberScroll(top, navigation)`，切回时从 `getSnapshot().scrollTop` 取回。用户浏览旧问题时，更新提示允许主动回到最新一轮。

如需三档过程、显示设置、图表与数据视图、选区替换和版本对比，请参阅[公开过程与结果](turn-display.md)。

## 第三步，按功能接入

| 用户操作 | 控制器 | 宿主接口与约束 |
| --- | --- | --- |
| 浏览、搜索、移动、星标、归档 | `filter({groupId, query, unread, pending})`、`more()`、`updateGroup(edit)`、`updateSession(id, edit)` | `listSessions`、`readDirectoryChanges`、`updateGroup`、`updateSessionView`。个人分组只改个人目录，删除分组后会话仍可访问 |
| 只标记看到的内容 | `markRead(lastSequence, navigation)` | `markRead` 由使用者明确触发。列表刷新和后台运行不清除未读 |
| 从问题定位到答案 | `findQuestions(query)`、`jump(questionId)`、`page("older")`、`page("newer")`、`jump()` | `listQuestions`、`readTurnWindow` 默认每页 10 轮。直接加载目标附近，不把局部历史送给完整事件回放器 |
| 展开与收起过程 | `details(runId)`、`details(runId, true)`、`collapse()` | `readRunDetails` 按需获取。收起时中止未完成读取，详情失败保留正文 |
| 上传或确认选区 | `captureEdit()` 返回一次有条件更新函数 | 先记录原会话与草稿修订。异步完成后若已重新导航或修改过输入，更新函数返回 false。由产品提示重新选择 |
| 发送、核对和重试 | `edit(patch)`、`send()`、`check()`、`retry()`、`restore()` | `submitTurn` 与 `getReceipt` 使用同一 `clientRequestId`。只有原回执明确不存在时才允许手动重试原内容。服务端按完全相同的意图去重 |
| 追加或排队 | `editSteering(text)`、`steer()`、`queue()`、`checkQueued(id)`、`restoreQueued(id)` | 本轮补充绑定运行和原生轮次。排队只表示已进入队列。由服务器调度、鉴权和确认启动。补充被拒时用户可把内容追加到新草稿 |
| 审批、问答与取消 | `workspace.inbox`、`control({type:"cancel",runId})`、`checkControl(input)` | `pendingRequests` 返回完整且有权操作的请求，独立于目录页。用 `submitControl`、`getReceipt` 查证，已提交不表示引擎已接收。停止状态以已保存的运行终态为准 |
| 核实交付和查看结果 | `delivery(runId)`、`readResult(runId, file)`、`closeResult()` | `delivery` 区分等待、准备交付、部分交付和已交付。只在用户点击时加载当前运行列出的文件版本。界面最多预览 16,384 个 UTF-16 码元，完整结果可切换视图。需要全文时用 Host 客户端的 `readResult` 重新鉴权读取 |

可独立组合 `createSessionDirectory`、`createTurnWindow` 和 `createSubmission`。自行组合时需在身份变更后同时销毁三者。各模块都提供 `getSnapshot()`、`subscribe(fn)`、`dispose()`。时间线的完整回放协议见 [协议与恢复](protocol.md)。

### 草稿与刷新

默认只在内存保留草稿。产品可注入 `readLocal(sessionId)` 和 `saveLocal(sessionId, state)` 保存 `SubmissionView`。先依据账号、空间和授权校验缓存，再按会话取值。它包含待发送的正文、文件引用、排队记录与请求 ID，可能包含敏感内容，不应写进通用日志。需要跨设备编辑时可将宿主存储接到 [草稿同步](draft-sync.md)。

```ts
const accept = workspace.captureEdit();
const selection = await hostEditor.chooseAuthorizedSelection();
if (selection) {
  const applied = accept({
    references: [{
      resourceId: selection.resourceId,
      version: selection.version,
      selectionId: selection.selectionId,
    }],
    expectedConfigRevision: selection.configRevision,
    required: ["versionedReferences", "pinnedConfig"],
  });
  if (!applied) hostEditor.showReselect();
}
```

点击发送时，文本、附件和配置组成不可变的提交记录。只有草稿仍是同一修订时，受理回执才会清空输入。排队条目单独核对，失败后用户可以逐条恢复原文。刷新后选中会话时，未确认的发送先查原回执。还未上传的本机文件由产品提示重选。

需要跨刷新核对审批时，可同时接入 `readControls()` 和 `saveControls(tickets)`。记录仅包含运行、会话、操作类型、请求标识，不包含答案、决定内容或补充文字。调用 `refresh()` 时先查询原操作，再刷新待办。查询失败仍标为待核实，不自动重做。持久记录的期限、访问和清理由宿主控制。

### 继续未完成的回答

先调用 `workspace.delivery(runId)` 核对交付。如果 Host 为会话声明了 `capabilities.resume === true`，这次运行可继续且没有结果待核实，界面才提供“继续未完成的回答”。用户点击后，`workspace.resume(runId)` 用独立请求 ID 和明确的 `resumeRunId` 提交，保留输入框、选区和附件。重复点击、自动刷新、回放历史都不会再次发起。失联时复用发送回执的查询流程，不能根据部分输出猜测外部工具是否生效。

### 分享指定版本

`previewShare({runId,messageId,version,files:[]})` 仅选择当前窗口内一条已完成的回答。Host 声明交付未完成时，隐藏分享入口。文件逐项勾选，每次修改都重新请求预览。确认调用 `share({recipientId,expiresAt})`，过期时间为毫秒时间戳。内置组件默认 24 小时，产品可通过控制器使用更短有效期。

创建者用 `revokeShare()` 撤销当前分享。接收者通过 Host 客户端的 `readShare({shareId}, signal)` 和 `readSharedFile({shareId,resourceId,version}, signal)` 读取。宿主每次检查接收者、版本、有效期与撤销状态。已经保存到接收者本机的副本无法远程收回。展示层只给出分享标识，接收者路由、通知和审计由产品提供。

## 复验

```sh
npm run build
node --test test/conversation-workspace.test.mjs
CHROMIUM_PATH=/path/to/chromium node test/conversation-workspace-browser.mjs
```

控制器测试覆盖 100 次 A → B → A、两账号与两空间、迟到上传与回执、排队恢复、审批核对、撤权、窗口定位和文件版本。浏览器脚本使用确定性服务替身，在 React 和 Vue 中验证窄屏、宽屏、中文输入、审批、问题定位与分享。正式上线前，还应以实际授权与存储配置执行宿主联调。

## 固定本次发送的模型、文件和技能

工作台可使用 `workspace.edit` 设置业务系统选择的版本。用户切换模型后，原排队请求保留原输入。服务端通过可信配置和 `prepareTurn` 再次验证，缺少版本或配置变化时保留未发送的内容。示例中的标识仅用于说明字段。

```ts
workspace.edit({
  text: "汇总华东工单",
  modelId: "analysis-model",
  expectedConfigRevision: "config-12",
  skills: [{ skillId: "weekly-summary", version: "3" }],
  references: [{ resourceId: "tickets", version: "7", selectionId: "east" }],
  required: ["pinnedConfig", "versionedReferences"]
});
await workspace.send();
```

服务端返回的实际模型和引用可在 `workspace.getSnapshot().submission?.receipt` 中核对。模板默认使用回显进程。准备自有模型后，按[双框架示例](../examples/workspace/sessions/README.md)运行真实引擎检查。

## 个人记忆与回答版本

使用两仓当前源码安装，参见[可运行示例](../examples/workspace/sessions/)。现有候选版清单仍为 UI Kit 0.24.0-rc.3、Host 0.5.0-rc.3、Client 0.7.0-rc.4 和 Rust worker 0.6.4。已经发布的同名附件没有本次工作台接口。接入项目时固定源码提交并保留本次包的校验值。

### 管理个人记忆

后端配置 [WorkspaceContext](https://github.com/shiluyuan/agent-kernel/blob/main/docs/workspace-context.md)，按登录身份授予读取、修改、召回权限。产品启用 `memory: true` 后，React 和 Vue 的 `WorkspaceComposer` 会显示管理入口和单次停用开关。只读接入可以注入省略了 `changeMemory` 的 Host。系统不会把用户输入自动保存成个人偏好。

```ts
const workspace = createConversationWorkspace({
  ...scope, host: createWorkspaceHttpClient(), memory: true,
});
await workspace.refresh();
await workspace.newSession();
await workspace.openMemories();
const seen = workspace.getSnapshot().memory?.snapshot;
if (seen && !seen.items.some(item => item.id === "report")) {
  // 在用户明确保存后调用。更正时传 correct，删除时传 forget 和 key。
  await workspace.changeMemory({
    action: "remember", key: "report", content: "周报优先列出阻塞项",
  }, seen.revision);
}
workspace.closeMemories();
workspace.edit({ text: "只根据本次内容回答", useMemory: false });
```

提交时绑定已读取的版本。发生冲突或响应丢失时重新读取并核对结果。关闭面板、切换会话和注销都会丢弃当前面板快照。历史对话中已发出的内容会保留。产品若持久化草稿，需要限定存储范围并实现注销清理。

### 重新生成、比较和编辑分支

`describeSession` 返回可选的 `versions`、`regenerate` 和 `branch`。只向用户呈现当前允许的操作。启用版本读取时，Host 实现 `listAnswerVersions`。编辑与重新生成均走 `submitTurn` 和已有的请求回执。失败或未知结果时先查回执，避免产生两次执行。

| 操作 | 前端 | 产生的变化 |
| --- | --- | --- |
| 查看版本 | `await workspace.versions(row.runId)` | 获取版本页。传入第二个参数 `true` 加载更早记录 |
| 比较版本 | `workspace.selectVersion(older.runId)` | 保留当前回答，在其下显示选中的历史回答。不会改变其他用户看到的版本 |
| 重新生成 | `await workspace.revise(row.runId, "regenerate")` | 服务端核实最新成功版本后执行，原问题位置保持不变。已有草稿保留 |
| 编辑并分支 | `await workspace.revise(older.runId, "branch", editedText)` | 以当前或选中的旧版本为来源，创建独立会话并提交新问题 |

服务端核查当前成员、源会话、目标会话及版本。只能从符合条件的纯文本回答发起。历史写操作、文件、任务和技能不会自动重放。分支的首轮只带原问题前获准使用的上下文，后续独立发展。详见[服务端约束](https://github.com/shiluyuan/agent-kernel/blob/main/docs/answer-versions.md)。

[过程和结果组件](turn-display.md)支持三档粒度、公开步骤、展示设置和结果预览。产品侧需要自行接入文件保存和 SQL 执行权限。控件默认只处理预览，编辑不会覆盖源文件。
