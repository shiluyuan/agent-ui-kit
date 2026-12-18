# AG-UI 1.0 验证与恢复

## 一致性测试

在 UI Kit 根目录执行 `npm ci && npm run build && node test/ag-ui-official.mjs`。需要 curl、tar、Node 24、npm 和网络。也可用 AG_UI_ARCHIVE 指定已有源码包，脚本校验 SHA-256 后才解包。依赖安装禁用生命周期脚本，临时目录结束后删除。

- 上游固定为 [ag-ui-protocol/ag-ui e27855a](https://github.com/ag-ui-protocol/ag-ui/tree/e27855aef5b73d505c9afd5b5854f6e0d242c247/spec/1.0)。运行 schema、fixtures、conformance 以及 TypeScript HttpAgent 流式测试，SDK 为 1.0.5。
- 基准共 1,080 项。流式组包括 68 个 HTTP/SSE 用例与一个用例发现检查。第二次运行同一流式组，保留官方预期断言，再对 SDK 接受的事件执行 projectAgUiRun 和 replayEvents，检查终态、消息内容与私密推理隔离。协议非法输入由 SDK 拒绝。两组有重叠。
- 这些测试覆盖上述固定版本、入口和用例。未执行其他语言 SDK 或全部后端的认证。适配器本身不负责替代 SDK 的 wire 校验。工具调用需要服务端授权。默认不显示私密推理、加密内容和敏感历史。

## 两种数据来源

**已有官方客户端。** 把 SDK 校验后的完整事件列表交给 `projectAgUiRun(events, {requestRunId, steps:true})`。首帧错误绑定请求 ID，晚到错误优先于成功，重新打开同一条消息会拼接文本。消息快照会修正或撤回已经展示的文本。未展示的历史默认不主动公开。需要实时逐帧映射且上游严格有序时可用 `createAgUiAdapter`。

**可恢复宿主。** 宿主先持久化授权范围内的事件，再提供只读 SSE 和检查点。以下信封是本项目附加的投递格式。不要把它作为 AG-UI 原生事件发给第三方客户端。

```json
{"threadId":"t1","runId":"r1","sequence":1,"event":{"type":"RUN_STARTED","threadId":"t1","runId":"r1"}}
```

sequence 从 1 连续递增，SSE id 若存在必须等于 sequence。首帧必须是 RUN_STARTED，最后一帧必须是已经确定的 RUN_FINISHED 或 RUN_ERROR。上游允许晚到失败时，宿主应在 SDK 完成校验后再提交终态。STATE_SNAPSHOT 标注递增的 stateVersion。STATE_DELTA 还须携带精确的 baseVersion，且 stateVersion 等于 baseVersion 加一。

```js
import {createAgUiReceiver, followAgUi, resumeAgUiRun} from "@shiluyuan/agent-ui-kit/adapters/ag-ui";

export async function attach(host, threadId, runId, signal) {
  const receiver = createAgUiReceiver({
    threadId, runId, validate: frame => host.acceptedBySdk(frame),
    initialState: host.initialState, initialVersion: host.initialVersion ?? 0
  });
  const prefix = await host.committedPrefix(threadId, runId);
  if (prefix.length) receiver.restore(prefix);
  return followAgUi(receiver, {
    signal,
    connect: (after, s) => host.getReplayStream(threadId, runId, after, s),
    checkpoint: s => host.readVerifiedPrefix(threadId, runId, s),
    publish: (receipt, mode) => host.commitProjection(receipt, mode)
  });
}
```

connect 返回 Web Response，Content-Type 为 text/event-stream。checkpoint 返回从 1 开始、包含已确认前缀的完整信封数组。一次只订阅一个接收器。默认最多 50,000 帧，单帧文本上限约 1 MiB。GET 断流时从最近提交的游标退避重连。序列缺口、版本冲突、409 或 410 触发检查点恢复。与已提交历史冲突的分支会被拒绝。认证失败不会重试。映射回调须无副作用。重新连接绝不自动重发执行任务的 POST。

publish 由宿主在同一事务内提交游标、授权后的展示数据和状态版本。append 表示追加，replace 表示替换该轮投影。提交失败会回退内存状态。原始帧、state、messageSnapshot 和 interrupts 仅保留在可信宿主。不要把整个 receipt 写入前端或普通日志。

## 中断后继续

```js
const request = resumeAgUiRun({
  threadId: receipt.threadId, runId: receipt.runId, state: receipt.state,
  messages: authorizedHistory, interrupts: receipt.interrupts
}, nextRunId, answers, {validate: (schema, payload) => validateSchema(schema, payload)});
```

同一 threadId 使用新的 runId，逐项提供 interruptId 和 resolved 或 cancelled。已声明 responseSchema 的回答必须校验。缺失、重复、过期或携带执行参数的取消会被拒绝。先在服务端按用户、会话和中断 ID 认领一次性操作，再提交请求。不要从展示行重建模型历史。示例测试 `node --test test/ag-ui-recovery.test.mjs` 通过本地 HTTP 模拟断流、重复、冲突和下一轮提交。
