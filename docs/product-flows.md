# 从产品原生事件到主对话和助手侧栏

适用于 UI Kit 0.24.0。主对话可包含会话导航，助手侧栏可放在编辑器、数据集或场景旁。两者共用一份状态和一个订阅。React 与 Vue 的挂载方式见 [AgentPanel](agent-panel.md)。

| 宿主 | 建议起点 | 对应的源码入口 | 宿主保留的责任 |
| --- | --- | --- | --- |
| [Loom](loom.md) | 主对话配合产物预览 | projectLoomEvent、createLoomSteerControl、projectLoomArtifact | 任务归属、追加输入授权、版本及文件读取 |
| [Tower](tower.md) | 编辑器旁的助手侧栏 | projectTowerEvent | WS 重放边界、权限决策、命令及差异脱敏、PTY |
| [MRI Data Agent](mri.md) | 数据浏览侧栏与主对话切换 | createMriTurnAdapter、projectMriTask | 项目可见性、任务问题版本、研究数据隔离 |
| [Blender Pilot](blender.md) | 场景旁的助手侧栏 | projectBlenderEvent | 操作授权、场景检查、文件恢复及受控下载 |

## 公共日志和恢复

后端可以选择 Kernel 的事实流，或接入一个产品的原生事件。对同一运行只选一个权威写入来源。前者使用示例 `commitFact`，后者可以使用 [Node 24 SQLite 示例](../examples/sqlite-host.mjs) 的 `commitSource`。浏览器只读公共事件和检查点。

```js
import { projectLoomEvent } from "@shiluyuan/agent-ui-kit/adapters/loom";

// sessionId、scope 和 streamId 由服务端授权并固定到当前来源。
// row 来自已验证所属任务和运行的持久化记录。
const events = journal.commitSource(sessionId, {
  runId: scope.runId,
  streamId,
  sequence: String(row.sequence),
  frame: row
}, (frame) => projectLoomEvent(frame, scope));
if (events.length) notifyReaders(sessionId);
```

1. 来源按会话、流实例、运行分区。流实例包含租户、生产者和 epoch。重建来源时只在原生协议要求切代时更新它。先检查访问权限、窗口和原生游标，再投影。同步标记不占用数据帧的序号。允许全局序号中间有空档，需要连续序号的 Tower 应先检查上一游标。
2. 使用正十进制字符串，最多 39 位，大序号避免经过 JS Number。同一来源重投先核对规范化 JSON 的 SHA-256。冲突或未知旧帧需重新取得权威历史。空投影也要记录回执。原文不会写入回执表，哈希也不应对外提供。
3. 同步投影回调接收帧及最新完整会话状态。每一帧的所有草稿和回执在同一个 SQLite 事务内提交，每跨过 128 条公共事件同步保存一次检查点。回调只能读取状态，禁止修改状态或触发外部副作用。MRI 每轮转换器有内存状态，回滚或进程重启后先用已提交的原生历史重建，重建期间不要重发 UI 事件。对话与归档分别维护游标。
4. 写入后再通知读取方，断线通过公共游标续接。拒绝访问时订阅者会收到空视图，同一账号完成授权后可续接。更换账号或租户必须销毁原订阅、缓存、草稿和面板实例。过期快照追平前不会回退已显示的进度。
5. SQLite 示例复用最近一个会话的已提交状态，其他写入使缓存失效。重启后从检查点与后续公共日志恢复。高频生产链路应批量处理、限制输入大小、持久化原生版本并按实测成本设置检查点间隔。远程工具副作用需宿主提供操作幂等和结果核对。

## 回归

在仓库根目录使用 Node 24 执行。浏览器检查需要 Chromium，环境变量 CHROMIUM_PATH 可指定路径。

```sh
npm ci
npm test
node test/agent-panel-browser.mjs
node test/product-flows.mjs
```

组合用例用四类原生结构的合成帧并发交错写入同一会话，经过 SQLite、HTTP、SSE、React、断流续接和刷新，检查最终答案唯一、草稿不丢以及窄屏布局。这组用例也可在独立安装的发行包上运行。各宿主可选源码联测的条件和覆盖边界见上表链接。用例本身不访问真实模型、不操作生产资源。
