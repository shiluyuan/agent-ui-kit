# 一个会话，多种事件视图

宿主先把当前用户有权看到的来源事件映射成 UI 事件，按会话顺序持久化。视图配置作用在归约后的条目上。更换展示方案、展开工具、打开产物或把审批移到侧栏都可以直接使用当前状态，也可以基于检查点重新构建视图。

| preset | 适用视图 | 默认呈现 |
| --- | --- | --- |
| compact | Bot 聊天和小屏入口 | 正文、任务摘要、产物链接、待办；收起过程噪声，隐藏带 commentary 标记的过程消息 |
| standard | 通用对话 | 延续已有默认值，工具和公开摘要可展开，产物用卡片展示 |
| detailed | 开发工作台、运行检查 | 展开工具、公开摘要、计划和用量，展示命令输出、差异、输入回执和子执行 |
| professional | 重放、定位异常 | 保留详细视图内容，给工具与公开摘要添加精确到毫秒的 UTC 时间标记 |

React 的 AgentUI 和 Conversation，以及 Vue 的 AgentUI 与 useTimeline，使用相同的 preset 和 display。未指定 preset 时继承父配置。显式 preset 从该预设开始，再应用当前层的 display 覆盖。density 只控制视觉间距。命名空间可通过 extensions 白名单挑选。只接收已公开的推理摘要。

```tsx
<AgentUI preset="compact" display={{ artifacts: "card", tasks: "detailed" }}>
  <Conversation state={state} />
</AgentUI>
```

专业档显示每个条目首次出现的事件时间，和摘要最终完成时间可能不同。将 `display.processTime` 设为 `hidden` 可关闭时间标签，或在其他档位设为 `shown` 单独启用。切换档位不改变原始记录、订阅或执行权限。

### 自定义对话界面

只需判断折叠方式和诊断信息时，可以复用 `processVisibility`。它从主包及 `/react`、`/vue`、`/core` 均可导入。无框架的宿主使用 `/core`，避免引入 React 或 Vue。未指定档位或传入未知值时，该函数采用标准档。

```ts
import { processVisibility } from "@shiluyuan/agent-ui-kit/core";

const { level, showProcess, expanded, diagnostics } = processVisibility("professional");
```

| 档位 | showProcess | expanded | diagnostics |
| --- | --- | --- | --- |
| compact | false | false | false |
| standard | true | false | false |
| detailed | true | true | false |
| professional | true | true | true |

自绘卡片时将权限确认、用户提问和失败提醒保留为单独的入口。应用可根据运行中或已完成状态调整初始折叠，并允许用户手动展开。详细和专业档只能显示服务端已授权的数据。

### 公开摘要与历史记录

Kernel 只投影 `visibility: "public-summary"` 的 `reasoning.delta` 和 `reasoning.completed`。缺少标记或标为私有的帧会跳过，后续正文照常处理。AG-UI 接入必须由宿主显式设置 `publicSummaries: true` 并确认来源是公开摘要。若某条上游消息明确指定了其他可见性，适配器仍会忽略它。摘要与正文即使使用相同消息编号，增量也会分别归集。

已有的 v1 事件与检查点包含公开标记，可以直接重放。宿主曾经缓存的归约对象若缺少标记，应从原始事件或检查点重建。界面会隐藏无标记的摘要，生成检查点时也不会为它补造标记。没有公开摘要的引擎仍可以展示真实调用记录和可见进度。

### 过程分组

需要把连续的工具与公开摘要折成一行，可设置 display={{ processGroups: "collapsed", tools: "summary", reasoning: "collapsed" }}。分组按运行归属区分，不会合并权限请求、提问、交付物或最终回复。React 提供默认折叠控件。Vue 可通过 useTimeline 的 rows 和 scoped cards 实现宿主布局。

将 `approvals` 或 `interactions` 设为 `"host"` 后，在侧栏用 `<Inbox routedOnly>` 展示移出的待办。默认内联的待办即使来自隐藏的子执行，或者已经落在历史分页之外，也会保留入口。自定义卡片只处理符合当前配置的条目。没有公开 fallback 的扩展需要宿主提供渲染器。

## 精确选择条目与布局

`display.entries` 可选择 message、reasoning、tool、approval、interaction、activity、task、artifact、delegation、diff、terminal、usage、input、extension。默认值为 all。待处理的内联审批和提问在选择列表外也能到达。纯产物页可用以下配置，并把收件箱放在导航区。运行错误和断线提示由 React Conversation 的状态区域独立展示。

```tsx
<AgentUI display={{
  entries: ["artifact"], artifacts: "card", approvals: "host", interactions: "host"
}}>
  <Conversation state={state} actions={actions} capabilities={capabilities} />
  <PendingList routedOnly state={state} actions={actions} capabilities={capabilities} />
</AgentUI>
```

简洁聊天中也可以区分业务产物。例如 `display={{extensions: ["loom.preview"], tools: "summary"}}` 只允许该命名空间的扩展条目进入渲染器。切换到详细模式仍只接收宿主已经发布的事实。

Vue 的子组件可以调用 `const view = useTimeline(() => live.value.state)`。用 `view.value.rows` 渲染按配置选出的条目或过程组，用 `view.value.inbox` 渲染交给宿主的待办。ApprovalCard 和 InteractionCard 分别接受 resolveApproval 和 answer。后者支持文本、单选、多选、失败重试以及等待真实回执。自定义视图单独传入 useTimeline 的 display 时，可将返回的 display 字段作为单卡的 mode。宿主可以将当前 preset 保存到自己的用户偏好；恢复页面时用同一份会话检查点。

## 输入框、待办与运行树

从 `@shiluyuan/agent-ui-kit/react` 或 `@shiluyuan/agent-ui-kit/vue` 导入下列组件。两端使用同一个 `ConversationState`，由宿主提供已授权的 `actions` 和 `capabilities`。输入框和待办列表只启用同时具有回调和对应能力标记的操作。宿主仍需在处理请求时校验权限和目标。

| 组件 | 接入方式 |
| --- | --- |
| `Composer` | 传 `sessionId`、`actions`、`capabilities`。默认调用 `send`。传入 `steerTarget={{ runId, expectedTurnId }}` 后调用 `steer`，向指定轮次追加文本。单独的 `runId` 属性指定停止按钮的目标，由 `cancel` 处理。 |
| `PendingList` / `Inbox` | 两个名称指向同一组件。传入 `state`，默认列出会话中所有待处理审批和问答。开启 `routedOnly` 后仅显示当前 `preset` 和 `display` 分配给宿主的待办。让列表和主时间线继承同一份显示配置，可避免重复出现可操作的卡片。 |
| `RunTree` | 传入 `state`，按 `parentRunId` 展示父子执行及状态。父执行暂缺时子执行先显示在根层，父执行到达后自动归入对应分支，同级保留首次出现顺序。自绘时可从 `/core` 导入 `buildRunForest(state)`，每个节点包含 `run` 和 `children`。 |

在 Vue 3 中，可以把以下组件放进已有会话页。示例中的 `state`、`actions` 和 `capabilities` 由页面传入。React 使用同名组件和属性，见上面的 JSX 示例和[输入框接入](integration.md)。

```vue
<script setup lang="ts">
import { AgentUI, Composer, Inbox, RunTree } from "@shiluyuan/agent-ui-kit/vue";
import type { Actions, Capabilities, ConversationState } from "@shiluyuan/agent-ui-kit/core";

defineProps<{ state: ConversationState; actions: Actions; capabilities: Capabilities }>();
</script>

<template>
  <AgentUI :display="{ approvals: 'host', interactions: 'host' }">
    <aside>
      <RunTree :state="state" />
      <Inbox routed-only :state="state" :actions="actions"
             :capabilities="capabilities" :receipt-timeout-ms="30000" />
    </aside>
    <Composer :session-id="state.sessionId" :actions="actions" :capabilities="capabilities" />
  </AgentUI>
</template>
```

`Enter` 发送，`Shift+Enter` 换行，输入法组词期间的回车不会提交。普通发送模式支持只发附件。宿主的 `pickAttachments` 返回含 `resourceId`、`label` 和可选 `mediaType` 的资源引用，输入框按 `resourceId` 去重。选择附件期间暂停发送。追加到当前轮次只支持文本。

切换会话或 `steerTarget` 的运行、轮次时，输入框重建并清空旧附件。React 和 Vue 的 `initialText` 在新输入框创建时读取，`onDraftChange` 收到 `{ sessionId, steerTarget?, text }`。宿主可按会话和目标轮次保存草稿，重新进入时传回 `initialText`。成功发送会清空已提交的草稿，发送期间继续输入的文字会保留。组件不自行把草稿写入浏览器存储。

## 在侧栏复用一张审批卡或问答卡

React 的 `Approval`、`Interaction` 和 Vue 的 `ApprovalCard`、`InteractionCard` 都可放在固定的面板位置。宿主传入当前的 `sessionId` 和归约器生成的 `entry`。同一请求更新或切换外观时保留草稿和提交状态。切换会话或选中另一条请求时，新卡从空白状态开始，即使两条请求使用同一个问题 ID。旧请求的延迟回执只对应旧操作。已提交的决定和答案仍由宿主事件确认。

React 单卡使用 `actions` 与 `capabilities`。Vue 单卡直接接收 `resolveApproval` 或 `answer`，只读时省略回调。

### 回执超时与手动重试

通过 `receiptTimeoutMs` 配置审批、回答和停止请求的等待时间。React 的 `Conversation`、两端的待办列表、单卡和 `Composer` 均可传入。默认 30 秒，从提交开始计时，包含网络等待时间。发送消息、追加文本和选择附件按回调返回结果结束本次操作，宿主自行设置这些回调的网络超时。

| 状态 | 界面和宿主行为 |
| --- | --- |
| `submitting` | 回调正在执行，同一操作暂时锁定。 |
| `accepted` | 回调已成功返回，仍在等待权威事件。审批由 `approval.resolved` 确认，回答由 `interaction.answered` 确认，失效由对应的 `.expired` 事件处理。停止请求以运行状态为准，宿主在终态后移除输入框的 `runId`。 |
| `unconfirmed` | 到期仍未确认，界面提示结果未知，不自动重发。用户可重新点原审批选项、重试原答案或再次点击停止。相同操作沿用原 `clientRequestId`，待确认期间不能改选相反的审批决定或编辑已提交的答案。 |
| `error` | 回调抛错或返回被拒绝的 Promise 时显示错误，保留输入。直接重试同一操作沿用原 ID。此前已超时的操作重试失败时仍保持 `unconfirmed`。 |

宿主须把 `clientRequestId` 原样传给服务端，按授权主体、会话和操作身份持久化去重，同一 ID 携带不同参数时拒绝执行。刷新、组件重建和跨设备操作可能产生新 ID，服务端还要保证同一待办只生效一次。遇到冲突时读取最新待办或回放事件。超时和组件卸载只结束界面等待，服务端仍可能完成原操作。

自绘控件可从 `@shiluyuan/agent-ui-kit/core` 导入 `createAction` 和 `ActionState`。每个独立请求创建一个 `const perform = createAction(notify, receiptTimeoutMs)`，用 `perform.canSubmit(key)` 判断可否提交，并调用 `perform(key, clientRequestId => submit(clientRequestId))`。让 `key` 稳定标识选项或答案内容。收到权威回执后调用 `perform.reset()`，组件卸载时调用 `perform.dispose()`。若操作只等回调返回，第三个参数传 `false`。

### 跨运行续接

普通请求按会话、运行、请求种类和 `requestId` 区分。需要跨运行恢复的审批或问答使用会话级 `runId: null`，并在 `data.continuation` 保存 `{ originRunId, key }`。卡片将这两个字段原样传给 `resolveApproval` 或 `answer`。宿主在确认或过期事件中须保留原始 `requestId`、`runId` 和完整的 `continuation`。即使从检查点恢复，归约器也会拒绝来源运行或续接键不匹配的回执，原待办保持未处理。新运行承接后续工作，具体映射见[适配规则](adapters.md)。

## 已验证的来源边界

| 宿主 | 本版本实际经过的接入路径 |
| --- | --- |
| Ekko Studio | `/adapters/ekko` 将授权的原生 RunTaskPlan 映射为一张按 revision 更新的计划卡。计划结束但仍有未完成项时显示 ended。 |
| Orca | `/adapters/orca` 处理结构化工具块的运行中和完成回执；保留稳定 callId。未确认的结果显示 unknown。宿主在同一个调用有多个快照时按实际生命周期变化发布，只传已经授权的输入输出。 |
| OpenMausBot | `/adapters/openmausbot` 支持对话、工具调用和可选命令输出。用其原始 ACP 工具结束函数验证相同 callId 在不同运行之间互不覆盖。 |
| Ark | `/adapters/ark` 导出 projectArk，支持 outbox 中的消息快照、后台任务与产物版本。 |
| Loom、MRI | `/adapters/loom` 和 `/adapters/mri` 连接原生工具和归档，版本与原生预览由宿主管理。 |

上述入口覆盖表内路径。Ekko 的账号级收件箱、Orca 的原生权限、OpenMausBot 的问答仍须由宿主把已授权请求与回执映射为 approval / interaction。完整产品中的桌面、VM、文件管理和业务权限由原应用提供。使用 Kernel 的新宿主可以直接走 /adapters/kernel。CI 在固定的三个上游提交上执行原生生产函数；本地验收覆盖了 Ark、Loom、MRI 的原生模块与浏览器。

### 在长会话中翻页

React 的 `<Conversation pageSize={50}>` 初次显示最近 50 条独立记录。点开上一页后以条目标识保存历史边界，后续流式回复和新记录继续追加。未处理的审批可跨页显示，挂在消息上的任务跟随原消息。页大小控制初始渲染量，展开的历史会保留在 DOM 中。

Vue 自定义时间线可使用相同的分页逻辑。在 `setup` 中调用 `const { timeline, showEarlier } = usePagedTimeline(() => props.state, 50)`，从 `@shiluyuan/agent-ui-kit/vue` 引入该函数和 `vTimelineAnchor`。在包含列表的元素上使用 `v-timeline-anchor="state.sessionId"`，以 `row.key` 为每行的 key，并在 `timeline.hasEarlier` 为真时显示按钮。按钮调用 `showEarlier()`。指令会在翻页或回执移除旧审批时保持可见条目的位置。自定义滚动容器可以使用 `overflow-y: auto`。

### 按运行阶段切换展示

`selectFlowPresentation(state, views, runId)` 从 core 导出，React 和 Vue 共用。views 的 default 提供基础配置，其余阶段可覆写 preset 和 display。单个 runId 只看该运行；省略时汇总会话，优先显示待处理的提问或审批，然后是进行中的运行。全部结束后采用最近启动的运行结果，可配置 paused、failed 和 finished，历史失败不会覆盖后来成功的对话。阶段只决定展示，同一日志和操作回调继续使用。

```js
const views = {
  default: { preset: "compact" },
  active: { display: { tools: "summary", processGroups: "collapsed" } },
  waiting: { display: { approvals: "host", interactions: "host" } },
  failed: { preset: "detailed" },
  finished: { display: { artifacts: "card" } },
};
const { phase, presentation } = selectFlowPresentation(state, views, runId);
const timeline = selectTimeline(state, presentation);
```

侧栏可渲染 timeline.inbox，将待办留在主对话时改用 inline。runId 限定阶段判断；时间线可见条目的选择沿用 selectTimeline 的现有配置。


## 长会话与待办

分页时 React 传入 `pageSize`，Vue 使用 `usePagedTimeline`，纯逻辑接入可调用 `selectTimeline(state, { limit: 50 })`。独立侧栏可使用 `selectInbox(state, { display: { approvals: "host" } })` 读取移到宿主的待办，或用 `pendingEntries(state)` 读取全部待办。两者都保留事件顺序，不需要构建整段时间线。

请把 `ConversationState` 当作不可变快照，通过 `applyEvents` 生成下一份状态。对已存在的消息追加文字且显示阶段不变时，分页和待办可以复用索引。更新审批状态、修改可见性或新增消息时会重新计算。分页只限制展示范围，待办和挂靠任务可能使实际条目数超过页长。重放与状态复制仍有成本，宿主应按批传入已排序的连续增量，长历史可结合检查点恢复。

运行 `node test/browser-capacity.mjs --extended` 可在 React 桌面宽度和 Vue 移动宽度下增加十万条混合记录的回放测试。每档独立打开三个页面，每个页面测量十二次文字追加到可见的时延，并检查 50 条正文窗口外的旧审批仍可见。测试使用模拟记录和本机 Chromium，结果受设备和负载影响。

### 从宿主按需恢复历史

已有完整会话投影的宿主可以在服务端调用 `createHistoryIndex`。它只索引当前用户有权读取的不可变会话版本。每次授权范围或版本发生变化时，用新的完整投影替换索引。构建成本与条目和运行总数成正比。保留索引可让多个客户端复用，服务端仍负责持久化完整检查点和事件日志。

```js
import {
  createHistoryIndex, restoreHistoryPage, applyHistoryEvents,
} from "@shiluyuan/agent-ui-kit/core";

// 宿主读取已授权的完整状态。HTTP 端点还应限制请求的页长。
const index = createHistoryIndex(fullState);
const first = index.page({ limit: 50 });

// 客户端收到 JSON 后校验会话和版本，交给 React 或 Vue 渲染 view.state。
let view = restoreHistoryPage(sessionId, first);

// 向宿主请求上一页，或用引用所指向的 entry.key 跳转。
if (view.earlier) {
  const previous = index.page({ before: view.earlier, limit: 50 });
  view = restoreHistoryPage(sessionId, previous, view.state.sequence);
}
const around = index.page({ aroundKey: entryKey, limit: 50 });
view = restoreHistoryPage(sessionId, around, view.state.sequence);

// 服务端保证该批次从 after 对应的版本继续，先在完整状态上通过校验。
view = applyHistoryEvents(view, { after, events });
```

- `start` 和 `total` 按原始条目的首次出现顺序计数，`keys` 仅包含连续页内的条目。显示过滤和分组在之后执行。未决审批与提问、流式正文、活跃工具、计划与后台任务、关联的来源消息与任务卡，以及必要的运行上下文会额外返回。上下文可能跨页重复，按 `entry.key` 定位。
- 每次读取返回一页独立视图。通过 `earlier`、`hasLater` 标记缺口，清空定位参数即可返回最新页。宿主负责保存滚动锚点和丢弃失效请求，同版本的并发跳转仍需按发起顺序区分。跨会话、跨版本游标和过旧响应会触发 `ResyncRequired`。同一页上的未决项可由 `pendingEntries(view.state)` 读取。
- 页面省略完整历史和旧事件去重窗口。仅在宿主确保增量从 `view.state.sequence` 对应版本继续时，使用 `applyHistoryEvents` 更新已加载实体。缺少前缀、出现新实体或版本不一致时，从宿主重新读取当前页。新消息首次出现也需要刷新。该视图不能交给 `applyEvents`、`createCheckpoint` 或 `createHistoryIndex`。全局统计与持久化始终使用宿主完整状态。

在构建后运行 `node test/history-pages-browser.mjs` 可对照两条本地 HTTP 路径。两端读取同一份十万条混合会话，分别下载完整事件日志或服务端索引生成的首页。React 和 Vue 均使用 1280 像素宽度、50 条渲染窗口，每种方式打开三个新页面，每页追加十二次文字。测试比对首屏条目正文，操作旧审批，检查上一页和按引用跳转。导航到审批可见的时间取中位数，增量显示后再等一帧计算 P95。宿主预先归约和建索引的耗时、响应字节数单独列出。首次打开时才构建服务端索引的产品还需计入这部分成本。
