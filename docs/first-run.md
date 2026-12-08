# 在一个空项目里接入

固定版本安装以 [GitHub Release v0.13.1](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.1) 的归档为准。以下命令在空目录下载全部附件并校验 SHA-256。 私有仓库需要对该仓库有读取权限的 GitHub 账号。

```sh
gh release download v0.13.1 --repo shiluyuan/agent-ui-kit
sha256sum -c SHA256SUMS
```

需要 Node.js 24 来运行下面的 SQLite 示例。UI 库本身要求 Node.js 20.19+，React 18.3 / 19 或 Vue 3.3+。在上面的 Release 中取得安装包，或者在源码目录运行 `npm ci && npm pack`。得到的 .tgz 可交给现有项目或内部制品库。

## 在干净目录验证安装

把 .tgz 拷入空目录，然后按照应用的前端框架任选一组。命令会读取包内的示例事件并输出含回答的 HTML。

```sh
npm init -y
npm install ./shiluyuan-agent-ui-kit-0.13.1.tgz react@19 react-dom@19
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs react
```

```sh
npm init -y
npm install ./shiluyuan-agent-ui-kit-0.13.1.tgz vue@3
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs vue
```

如果已经运行 Kernel 的[第一轮执行](https://github.com/shiluyuan/agent-kernel/blob/main/docs/first-run.md)，在最后一条命令后追加 first-run.sqlite 的路径，即可显示这一轮的真实公开回复。示例以只读方式读取最新执行，把事实投影到独立的内存日志，在同一高水位生成并恢复检查点，再渲染页面。它面向开发者自己的演示数据库。要直接试用交互式网页，可在 UI Kit 源码目录运行 `npm ci && npm run demo` 并打开 http://127.0.0.1:4173。

## 换成业务系统的实时会话

后端为已登录用户提供历史页、快照和 SSE 三个读取入口。推荐每个页面实例为同一个账号、会话复用同一个 source。下方的 URL 是宿主实现的路由示例。

```ts
import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";

export function sessionSource(id: string) {
  const base = "/api/sessions/" + encodeURIComponent(id);
  const after = (cursor: string | null) => "?after=" + encodeURIComponent(cursor ?? "");
  return httpEventSource({
    initialSnapshot: true,
    page: cursor => base + "/events" + after(cursor),
    snapshot: () => base + "/snapshot",
    stream: cursor => base + "/stream" + after(cursor),
  });
}
```

| 路由 | 响应 |
| --- | --- |
| GET events | JSON 对象含 events、nextCursor 和可选的 hasMore |
| GET snapshot | JSON 对象含 checkpoint 和 cursor，或 events 和 cursor。检查点通过 createCheckpoint 生成 |
| GET stream | Content-Type 为 text/event-stream。每条 SSE message 的 data 是完整的事件页 JSON。先补发游标之后的记录，再推送实时增量 |
| POST 业务操作 | 宿主自行路由。使用 sessionId、runId、requestId 和 clientRequestId 定位并去重，浏览器等待持久回执 |

React 使用 `useConversation({sessionId, source})`，把 state 和 connection 传给 Conversation。Vue 使用同名组合函数，在子组件中用 `useTimeline(() => live.value.state)` 取得 rows 和 inbox。两个框架从 /styles.css 引入局部样式。账号切换时替换 source 并清除旧账号视图。[React 和 Vue 的可运行渲染](../examples/replay.mjs) · [宿主接线和操作签名](integration.md) · [展示预设与自定义](presentation.md)

## 与 Rust Kernel 对接

每个 worker 的 commitEvent 在宿主事务中完成去重、发布授权字段和分配会话 sequence，再返回确认。用 projectKernelEvent 处理运行时事实，使用宿主自己的事务发布 task.linked 和 artifact.saved。打开版本化产物的回调仍要核对当前用户的访问权。[小型 SQLite 宿主](../examples/sqlite-host.mjs) · [来源映射](adapters.md)
