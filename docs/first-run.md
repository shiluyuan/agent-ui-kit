# 在一个空项目里接入

想直接在浏览器发一条消息并收到 Agent 回答，请先看[完整应用示例](starter.md)。本文演示如何把 0.13.2 安装到自己的应用，先回放固定事件，再接入 Kernel 和业务 API。

示例使用 Node.js 24、npm 和 Bash。库本身要求 Node.js 20.19+，支持 React 18.3 / 19、Vue 3.3 至 3.x。包内的 `replay.mjs` 会加载 `node:sqlite`，请用 Node.js 24 运行，即使只回放样例。

## 准备安装包

任选下面一种方式得到归档，然后在同一个终端执行所选框架的安装命令。

**使用私有 GitHub Release**　需已登录 GitHub CLI 并有仓库读取权限。在空目录下载 [v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2) 全部附件并核对校验值。手头已有同一版的归档和校验文件时，跳过第一行。

```sh
gh release download v0.13.2 --repo shiluyuan/agent-ui-kit
sha256sum -c SHA256SUMS
UI_PACKAGE="$PWD/shiluyuan-agent-ui-kit-0.13.2.tgz"
npm init -y
```

**使用本地源码**　在 UI Kit 0.13.2 源码根目录执行。`npm pack` 会构建并打包代码，后两行在临时目录中创建独立应用。

```sh
npm ci
DEMO="$(mktemp -d)"
npm pack --pack-destination "$DEMO"
UI_PACKAGE="$DEMO/shiluyuan-agent-ui-kit-0.13.2.tgz"
test -s "$UI_PACKAGE"
mkdir "$DEMO/app" && cd "$DEMO/app"
npm init -y
```

已有应用时，直接在应用目录把 `UI_PACKAGE` 设为对应归档的绝对路径，省去 `npm init -y`。

## 选择框架并验证

按应用所用的框架任选一组。Vue 项目请从 `/vue` 导入，包的默认入口使用 React。

**React**

```sh
npm install "$UI_PACKAGE" react@19 react-dom@19
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs react > conversation.html
```

**Vue**

```sh
npm install "$UI_PACKAGE" vue@3
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs vue > conversation.html
```

打开 `conversation.html` 或执行 `grep -F '提交时附上运行记录。' conversation.html`。看到这句话表示包内事件已通过回放并由框架渲染。生成的是静态 HTML 片段，交互界面还要加载样式、订阅事件并绑定操作。

## 仅使用状态层

已有设计系统的应用只需安装归档。以下命令读取包内事件，既不依赖 React，也不依赖 Vue。

```sh
npm install "$UI_PACKAGE"
node --input-type=module <<'JS'
import { readFile } from "node:fs/promises";
import { replayEvents } from "@shiluyuan/agent-ui-kit/core";
const file = "node_modules/@shiluyuan/agent-ui-kit/docs/examples/conversation.jsonl";
const events = (await readFile(file, "utf8")).trim().split("\n").map(line => JSON.parse(line));
const state = replayEvents(events[0].sessionId, events);
for (const entry of state.entries.values()) {
  if (entry.kind === "message" && entry.role === "assistant") {
    console.log(state.sequence, entry.text);
  }
}
JS
```

预期输出为 `12 提交时附上运行记录。`。接收下一批数据时调用 `applyEvents(state, events)`，将返回的新状态交给视图。组件和数据模块的边界见[模块地图](modules.md)。

## 回放 Agent Kernel 0.6.4 的执行日志

在已安装 React 或 Vue 的示例项目中，把 `KERNEL_DIR` 设为 Linux 发行包解压后的根目录，或已运行 `cargo build --release --locked` 的 Kernel 源码目录。连接真实的本地 worker 和随附回显 Agent，无需模型密钥。

```sh
KERNEL_DIR=/absolute/path/to/agent-kernel
KERNEL_JOURNAL="$PWD/first-run.sqlite" node "$KERNEL_DIR/examples/quickstart.mjs"
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs react "$PWD/first-run.sqlite" > kernel.html
grep -F 'Hello from Agent Kernel' kernel.html
```

Vue 项目将上面的 `react` 换为 `vue`。这个程序只读演示数据库中的最后一次执行，在内存里转换事件、保存并恢复同一序号的检查点，最后输出 HTML。使用自己的演示数据库，避免把生产日志交给浏览器。参考 [Kernel 首次运行](https://github.com/shiluyuan/agent-kernel/blob/main/docs/first-run.md) 和[小型 SQLite 宿主](../examples/sqlite-host.mjs)。

## 用安装包启动本地应用

在已安装 React 和 React DOM 的示例项目中运行。请沿用上节的 `KERNEL_DIR`，在未设置 `KERNEL_BACKEND` 或 `KERNEL_CONFIG` 的终端中启动，默认使用本地回显。

```sh
npm install --save-dev esbuild@0.25.12
KERNEL_DIR="$KERNEL_DIR" node node_modules/@shiluyuan/agent-ui-kit/examples/starter/server.mjs
```

浏览器打开终端打印的本地地址，发送一段文字并核对回复。此演示保存单个会话，重置或关闭进程会丢弃内存记录。运行真实模型前请先阅读[应用配置与权限边界](starter.md)。

## 换成业务系统的实时会话

后端为已登录用户提供历史页、快照和 SSE。以下路径由应用实现。为每个账号和会话创建一次 `sessionSource(id)`，将得到的对象作为 `source` 参数传给页面。切换账号时更换事件源并清空旧视图。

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

| 路由 | 响应约定 |
| --- | --- |
| `GET events` | JSON 对象含 `events`、字符串 `nextCursor` 和可选的 `hasMore` |
| `GET snapshot` | 同一进度点的 `checkpoint` 和 `cursor`，或 `events` 和 `cursor`。使用 `createCheckpoint` 生成检查点 |
| `GET stream` | `text/event-stream`，每条 SSE 消息的 data 是完整的事件页 JSON。先补发游标之后的记录，再推送实时增量 |
| 业务操作 | 宿主自行实现发送、审批、取消和打开产物。校验身份及资源权限，使用操作 ID 去重，返回持久化后的结果 |

**React**　将 `sessionId` 和 `source` 传给[首页的 Chat 组件](../README.md#在页面中显示会话)。组件通过 `useConversation` 订阅更新。

**Vue**　下面的单文件组件显示消息正文。需要工具、审批和产物时，按[接入指南](integration.md)选择相应卡片。

```vue
<script setup lang="ts">
import { AgentUI, Message, useConversation, useTimeline } from "@shiluyuan/agent-ui-kit/vue";
import type { EventSourceAdapter } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

const props = defineProps<{ sessionId: string; source: EventSourceAdapter }>();
const live = useConversation({ sessionId: () => props.sessionId, source: () => props.source });
const view = useTimeline(() => live.value.state, { display: { entries: ["message"] } });
</script>

<template>
  <AgentUI preset="compact">
    <template v-for="row in view.rows" :key="row.key">
      <Message v-if="row.kind === 'entry' && row.entry.kind === 'message'" :entry="row.entry" />
    </template>
  </AgentUI>
</template>
```

## 从演示走向生产

- 在服务端的 `commitEvent` 中按执行身份和序号去重，用 `projectKernelEvent` 生成草稿。筛选当前用户可以看到的内容，在事务中分配会话级 `sequence`、持久化并提交，再向 worker 确认。用服务端业务事实发布 `task.linked` 和 `artifact.saved`。
- 宿主在每次请求中检查授权。界面隐藏字段、折叠卡片、停用按钮都不能替代服务端检查。模型凭据仅保存在服务端。
- 断开一次 SSE 再恢复，确认已完成回复只出现一次。换账号后不得继续收到旧会话事件。参见[事件协议与重连](protocol.md)和[适配器边界](adapters.md)。
