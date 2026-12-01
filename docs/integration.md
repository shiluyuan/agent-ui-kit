# 在新应用中使用 Kit

使用已打包的 @shiluyuan/agent-ui-kit。[首次接入](first-run.md)演示从空项目安装以及从真实 Kernel 日志渲染回复。以下示例中的 app 由业务宿主提供。

| 入口 | 面向谁 | 提供什么 |
| --- | --- | --- |
| `@shiluyuan/agent-ui-kit/core` | 任意框架、Node、SSR | 事件校验、确定性 reducer、重放和选择器。无网络和浏览器依赖 |
| `@shiluyuan/agent-ui-kit/vue` | Vue 宿主 | AgentUI、useConversation、useTimeline 和独立事件卡 |
| `@shiluyuan/agent-ui-kit/react` | React 宿主 | AgentUI、Conversation、Composer、工具卡、问答、审批、活动、任务卡、运行树和预览入口 |
| `@shiluyuan/agent-ui-kit/adapters/kernel` | 服务端宿主 | 将可公开的 Kernel 事实映射为 UI 草稿事件；宿主持久化后分配最终 ID/sequence |
| `@shiluyuan/agent-ui-kit/adapters/ag-ui` | 已有 AG-UI 来源 | 将指定版本的流映射为公共状态，处理文本、工具和中断语义 |
| `@shiluyuan/agent-ui-kit/styles.css` | 使用默认 React 视图的应用 | 局部样式与主题变量；React 和 ReactDOM 作为宿主 peer dependencies |

## 用现有业务 API 接入

1. 宿主鉴权后获得事件协议版本、可用事件族、操作权限、历史起点和订阅游标。服务端在每次操作时重新校验权限。
2. 客户端归约历史并接实时增量。源适配器处理协议差异，同一份状态可以被 Conversation、待办列表或独立 RunTree 读取。
3. 注册 `send, cancel, answer, resolveApproval, openArtifact` 等回调，按当前视图和用户能力决定显示哪些操作。宿主拥有传输、路由、错误提示和资源访问策略。
4. 在 AgentUI 根实例设置主题和显示策略。增加业务卡片时只注册其渲染器。开发者不需要写 Codex、DSH、Claude 专属 React 分支。

```tsx
// React 组件内，source 对象按账号和 sessionId 保持稳定。
const { state, connection } = useConversation({
  sessionId,
  source,
});
const actions = {
  send: app.send,
  cancel: app.cancel,
  answer: app.answer,
  resolveApproval: app.resolveApproval,
  openArtifact: app.openArtifact,
};

return (
  <AgentUI theme={app.theme} tokens={app.themeTokens} density="compact">
    <Conversation
      state={state}
      connection={connection}
      capabilities={app.capabilities}
      actions={actions}
      display={{ tools: "summary", artifacts: "card" }}
    />
    <Composer sessionId={sessionId} capabilities={app.capabilities} actions={actions} />
  </AgentUI>
);
```

`source` 是带 `readPage(cursor, signal), subscribe(after, onBatch, onDisconnect, onOpen), readSnapshot(signal)` 的宿主适配对象。组件卸载时必须取消订阅，忽略旧 session 的回调并释放缓冲。SSR 使用经授权的可序列化快照；客户端 hydration 从该快照高水位继续。宿主提供语言、时区和可翻译标签，异常文本按公开错误码映射。

## 回调契约

| 回调 | 请求要点 | 成功如何确认 |
| --- | --- | --- |
| send | sessionId、text、attachments、clientRequestId | HTTP/IPC 已受理后，消息和执行事件进入时间线 |
| cancel | sessionId、runId 或明确后台任务目标、clientRequestId | 对应执行/任务状态确认终止；请求期间可显示“正在停止” |
| answer | sessionId、runId、requestId、题目 ID → 答案、clientRequestId | interaction.answered |
| resolveApproval | sessionId、runId、requestId、optionId、clientRequestId | approval.resolved；不能用普通问答代替 |
| openArtifact | sessionId、artifactId、version | 宿主授权后返回内容描述、预览组件或短期下载位置 |

一个请求暂时离线时保留草稿和请求身份，允许用户重试；过期则显示原因。关键按钮要防止重复点击并处理多设备已经回答的情况。状态冲突时重新读取请求，不能乐观批准工具。业务结果和传输错误分别展示。只读面板仅注册所需的读取回调。

## 自绘与组件扩展

默认 Conversation 组合 Message、ToolCall、Interaction、Approval、Activity、TaskLink、Artifact 等视图；RunTree 和 PendingList 可放在对话以外。对同一事件选择多种展示不意味着重复执行。一个自定义表格工具可只替换 `renderToolOutput(entry)`，保留工具生命周期和可访问状态；整个信息架构差异较大的应用则使用 `core` 和选择器，自行实现视图。

富文本按安全 Markdown 处理；图片与文件引用通过宿主 resolver，任意 HTML 不在聊天 DOM 中执行。复制、滚动、主题切换与手动展开详情无需写入公共事件日志。
