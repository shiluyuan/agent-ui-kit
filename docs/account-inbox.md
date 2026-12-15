# 跨会话的账户待办

`createAccountInbox` 接收当前登录账户的**完整、已授权**待办清单。React 和 Vue 都提供 `AccountInbox`，沿用已有的审批和问答卡片。单会话页面继续使用 `PendingList` 或 `Inbox`。

## 从宿主同步

每次登录或权限边界变化后，创建独立的收件箱。由服务端指定 `accountId` 与 `authEpoch`。后者应是每次登录都不同的公开标识，不能填写访问令牌。旧会话退出时先取消旧订阅，再调用 `inbox.dispose()`，清空列表并使已保存的回调失效。

```ts
import { createAccountInbox } from "@shiluyuan/agent-ui-kit/core";

const inbox = createAccountInbox(
  { accountId, authEpoch },
  {
    resolveApproval: intent => host.decide(intent),
    answer: intent => host.answer(intent),
  },
);
const stop = host.onAuthorizedInbox(snapshot => inbox.replace(snapshot));

// 退出账户
stop();
inbox.dispose();
```

宿主可从经过授权的各会话状态调用 `pendingEntries(state)` 构造条目。必须从持久化记录获得来源、执行轮次和请求版本。请勿把客户端已打开页面的并集当作权威清单。一次快照示例如下。

```ts
inbox.replace({
  version: 1,
  complete: true,
  accountId,
  authEpoch,
  revision: 42,
  requests: [
    {
      origin: "ark",
      executionEpoch: "run-attempt-3",
      sessionId: state.sessionId,
      requestVersion: 2,
      entry, // 由 pendingEntries(state) 取得的待处理审批或问答
      capabilities: { resolveApproval: true, answer: false },
    },
  ],
});
```

- 清单 `revision` 与单项 `requestVersion` 都是非负安全整数。更高的清单版本整体替换旧列表，空数组会撤销全部待办。旧版本或同版本同内容返回 `false`。同版本内容或顺序冲突、跨账户、跨登录、非完整快照、重复身份等抛出 `ProtocolError` 并保留原列表。
- 身份由账户、登录、来源、会话、执行轮次、运行、请求种类和原生请求 ID 共同确定。改变请求内容，或者再次开放已经移除的请求，必须提高请求版本。仅调整排序或撤回某项操作权限时可以保留请求版本。宿主负责确保清单内的每个条目均属于所声明的账户和会话。
- `inbox.getSnapshot().items` 是只读列表。自定义视图可通过 `inbox.subscribe(listener)` 订阅，返回函数用于取消订阅。每次替换后从新列表获取回调。已失效的回调拒绝提交。服务端仍须校验任何已在途的操作。

## 接入卡片

两端在各自的 `AgentUI` 下渲染组件，传入同一个形状的 `inbox` 和可选的毫秒超时 `receiptTimeoutMs`。从 React 或 Vue 对应的包入口导入 `AccountInbox`。只有该行声明能力且创建收件箱时提供了对应回调，操作才会启用。

```tsx
<AgentUI>
  <AccountInbox inbox={inbox} receiptTimeoutMs={30000} />
</AgentUI>
```

```vue
<AgentUI>
  <AccountInbox :inbox="inbox" :receipt-timeout-ms="30000" />
</AgentUI>
```

操作沿用单卡的 `sessionId`、`runId`、`requestId`、`clientRequestId` 和延续信息，并附带 `accountId`、`authEpoch`、`origin`、`executionEpoch`、`requestVersion`。传输成功只表示宿主已受理。确认前保留卡片。超时不会自动重发，用户手动重试时复用原请求 ID 和决定。更高版本的完整快照移除已处理项，其他会话的草稿保留。

服务端需在同一事务内复核登录、权限、请求版本及待处理状态，按身份和 `clientRequestId` 幂等处理，拒绝近同时到达的第二个决定。收件箱只管理当前进程的显示和提交状态。重连后重新获取已授权清单。

完成构建后，运行 `node --test test/account-inbox.test.mjs` 和 `node test/account-inbox-browser.mjs`。后者使用本机 Chromium，覆盖 React 和 Vue 的同名请求、草稿、乱序快照、超时重试、版本切换与退出。

## 离开待办页后返回

只要登录身份未变，切换视图时保持同一个收件箱实例。若发送后尚未收到权威结果，重新挂载卡片会显示原决定并继续等待，不会自动重发。超时后只有明确点击重试才会再次提交相同的决定和原 `clientRequestId`。更新请求版本、移除待办、撤回能力或退出登录后，旧重试按钮立即失效。该恢复范围为当前实例的生命周期，刷新浏览器后需向宿主核对原回执。
