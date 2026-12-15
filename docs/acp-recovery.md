# 只读恢复旧版 ACP 工具记录

适用于已知旧版本把展示标题写进工具名、在执行后重复发送参数或重复发送同一结果，导致严格回放失败的已关闭会话。新任务继续使用正常投影和检查点。先保留原始日志，在宿主按用户、租户、会话和受影响的执行版本查询允许修复的记录。浏览器不能指定修复名单。

```js
const { checkpoint, cursor, observations } = journal.readLegacyAcpSnapshot(
  sessionId,
  authorizedRuns.map(({ executionId, epoch, runId }) => ({ executionId, epoch, runId })),
);
```

[SQLite 示例](../examples/sqlite-host.mjs)在一个只读事务里取完整公开日志与对应的私有事实，交给 `recoverLegacyAcpCheckpoint`。只支持从序号 1 的 `execution.prepared` 开始，后端为 `acp-v1`，以合法 `run.closed` 结束的连续单次执行。检查公开工具记录与事实的顺序、内容和最终状态。缺失、歧义或结果冲突时停止，由宿主人工核查。禁止以此路径执行工具、批准操作或重试任务。

恢复后的卡片保留初始名称和已知参数，执行后才到的参数不回填。相同结果只展示一次。观察记录只含运行、调用、序号和修复类型。检查点的去重窗口保留原始公开事件，可能含历史输入，返回前仍须检查当前读权限。原日志和标准缓存不改写。大日志请放在离线恢复任务中处理，重复读取同样的数据会重新验证整个会话。
