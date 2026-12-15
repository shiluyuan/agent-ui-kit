# 大会话分页

在宿主构建完整且已授权的会话投影，按租户、用户、会话和修订隔离缓存。每个不可变修订只建一次索引。在同一修订上分页或按条目定位。索引和首次回放的开销留在宿主，客户端按需取窗口。

```ts
import { createHistoryIndex, restoreHistoryPage, applyHistoryEvents } from "@shiluyuan/agent-ui-kit/core";

const index = createHistoryIndex(fullState);
const first = index.page({ limit: 50 });
const view = restoreHistoryPage(sessionId, first, lastAcceptedSequence);
const earlier = view.earlier && index.page({ before: view.earlier, limit: 50 });
const next = applyHistoryEvents(view, { after: view.state.sequence, events });
```

- 默认取最近 50 条。宿主限制请求大小，逐页复核权限。窗口外的活动项、待办及必要关联上下文会一起传输，所以实际载荷随活动项数量变化。
- 使用 `page({ aroundKey })` 跳到指定条目。跨修订的旧游标会失效。客户端传入已接收的最低序号，防止迟到页面覆盖新状态。
- 仅对已加载的对象应用按序、经宿主校验的增量。新对象、缺失前缀或游标不匹配时，捕获 `ResyncRequired` 并向宿主申请新窗口。局部状态不可用于持久化检查点或再次建立索引。
- 在设置好 `CHROMIUM_PATH` 的环境运行 `node test/history-pages-browser.mjs`，比较十万条记录的载荷、首屏耗时、流式更新和内存采样。测量值随环境和数据分布而变化。
