# React 与 Vue 的流式回复缓冲

同一群聊里多个 Agent 同时输出时，`createLiveBuffer` 可以让所有回复共用一次绘制。它从 `@shiluyuan/agent-ui-kit/core` 导出，无需 React、Vue 或 DOM。适合宿主已经维护会话历史、还想单独显示临时草稿的场景。

## 先确定输入语义

每个键代表一条独立回复。跨会话或跨运行可能重名时，可以用 `JSON.stringify([sessionId, runId, messageId])`。同一订阅内重新生成回复应使用新键。

`snapshot` 接收**截至当前的全文**，允许覆盖、缩短和清空。来源按片段追加时，宿主先按顺序归约，再交给缓冲区。协议校验、去重、游标推进和持久化仍处理每个原始事件。请勿把合并后的绘制批次写回事件日志。完整的会话重放见[协议与重连](protocol.md)。

```ts
import { createLiveBuffer } from "@shiluyuan/agent-ui-kit/core";

const replies = createLiveBuffer<string>((batch) => {
  for (const [key, update] of batch) console.log(key, update);
});

replies.snapshot("a", "第一段");
replies.snapshot("b", "还在写");
replies.snapshot("a", "改写");
replies.complete("a", "定稿");
// 同步发布一次。a 为 { type: "complete", value: "定稿", snapshot: "改写" }
// b 为 { type: "snapshot", value: "还在写" }
replies.snapshot("a", "迟到内容"); // 返回 false
replies.cancel("b"); // 发布 { type: "cancel" }，宿主可删除对应草稿
replies.dispose();
```

## 一份更新逻辑接入两个框架

以下示例以独立的回复列表为例。批次是按键在本批首次出现的顺序排列的 `ReadonlyMap`。发布后缓冲区不会再改动这张表，可以安全地在 React 函数式更新中读取。宿主传入的值也应保持不可变。

```ts
import { createLiveBuffer } from "@shiluyuan/agent-ui-kit/core";

type Rows = Map<string, { text: string; complete: boolean }>;
function createReplies(publish: (apply: (old: Rows) => Rows) => void) {
  return createLiveBuffer<string>((batch) => publish((old) => {
    const next = new Map(old);
    for (const [key, update] of batch) {
      if (old.get(key)?.complete) continue;
      if (update.type === "cancel") next.delete(key);
      else next.set(key, { text: update.value, complete: update.type === "complete" });
    }
    return next;
  }));
}

// 宿主订阅已排序的事件，按语义调用 snapshot、complete 和 cancel。
type Subscribe = (buffer: ReturnType<typeof createReplies>) => () => void;
```

React 中让每次订阅拥有自己的缓冲区。以下两个示例都在单个会话内使用，切换账号或会话时以新的会话标识作为组件的 `key`。

```tsx
import { useEffect, useState } from "react";

function useReplies(subscribe: Subscribe) {
  const [rows, setRows] = useState<Rows>(() => new Map());
  useEffect(() => {
    const buffer = createReplies(setRows);
    const stop = subscribe(buffer);
    return () => {
      buffer.dispose();
      stop();
    };
  }, [subscribe]);
  return rows;
}
```

Vue 3 中用 `shallowRef` 持有整张表，在挂载后订阅。

```ts
import { onMounted, onUnmounted, shallowRef } from "vue";

function useReplies(subscribe: Subscribe) {
  const rows = shallowRef<Rows>(new Map());
  const buffer = createReplies((apply) => { rows.value = apply(rows.value); });
  let stop: (() => void) | undefined;
  onMounted(() => { stop = subscribe(buffer); });
  onUnmounted(() => {
    buffer.dispose();
    stop?.();
  });
  return rows;
}
```

## 调度与终态

| 调用 | 行为 |
| --- | --- |
| `snapshot(key, value)` | 默认保留当前批次中该键的最新值。不同键独立更新。 |
| `complete(key, final)` | 立即发布整批。该键只出现一次，带上权威终稿及尚未绘制的 `snapshot`。没有待绘制草稿时省略 `snapshot`。 |
| `cancel(key)` | 丢弃该键尚未绘制的值，立即随其他键发布取消通知。业务取消请求由宿主另行发送。 |
| `flush()` | 立即发布当前批次并撤销调度，保留终态记录。断线续传前可调用。空批次不会发布。 |
| `discard()` | 撤销调度，清空待发布内容和终态记录。适合宿主已停掉旧事件源并用完整快照重置状态时使用。 |
| `dispose()` | 永久停止，撤销调度并清空记录。切换账号或组件卸载时仍要取消上游订阅。 |

前三个方法成功接收时返回 `true`。同一键的首个终态生效，处于保护窗口的键拒绝后续写入并返回 `false`。释放后所有写入均返回 `false`。

默认调度在可见页面请求一帧，同时设置 100 毫秒定时器，以便页面切到后台后仍能提交。页面已隐藏或没有动画帧接口时只设置 16 毫秒定时器。浏览器可能暂停或推迟计时，终态和显式刷新均无需等待下一帧。

`createLiveBuffer<Snapshot, Final = Snapshot>(publish, options)` 允许草稿与终稿类型不同。第二个参数的字段均可选。

| 字段 | 默认值与边界 |
| --- | --- |
| `merge(previous, incoming)` | 默认返回 `incoming`。纯函数只在同键、同批次内调用。例如保留首个时间戳可返回 `{ ...incoming, createdAt: previous.createdAt }`，跨批次时间戳从已有行读取。 |
| `schedule(flush)` | 替换默认调度，返回撤销函数。自定义调度器负责保证最终执行，例如 `flush => { const timer = setTimeout(flush, 32); return () => clearTimeout(timer); }`。 |
| `maxPending` | 默认为 256。待发布的不同键达到上限时提前发布，避免丢失并发回复。 |
| `maxClosed` | 默认为 1024。按终态到达顺序淘汰最早的键，只保留键，不保留终稿正文。 |

两个上限均要求正的安全整数。上限按键计数，单条内容的字节限制由宿主处理。超出窗口或重置后的旧事件仍须依靠上游游标和已保存历史去重。

[Ark 的事件映射](host-scenarios.md)会把累计式 `message.delta` 投影为 `message.snapshot`。宿主将 `message.committed` 交给 `complete`，只在已有草稿时替换临时行。随后同键的 `run.ended` 即使调用 `cancel` 也不会删除终稿。直接收到的历史消息仍由分页和刷新加载。原始 outbox 序号继续传入 `projectArk` 的 `sourceSequence`。
