# 在一个空项目里接入

[单 Agent 持久化接入](single-agent.md) · 给主对话、侧栏、浮窗和编辑助手增加 `--durable` 即可启用会话恢复、记忆和分支。以下单会话说明默认使用轻量模式。

想直接在浏览器发一条消息并收到 Agent 回答，请先看[完整应用示例](starter.md)。本文以当前源码版 0.20.0-rc.1 为主，先在独立应用回放事件，再接入 Kernel 和业务 API。保留 0.13.2 正式版的安装路径。

示例使用 Node.js 24、npm 和 Bash。库本身要求 Node.js 20.19+，支持 React 18.3 / 19、Vue 3.3 至 3.x。包内的 `replay.mjs` 会加载 `node:sqlite`，请用 Node.js 24 运行，即使只回放样例。

## 准备安装包

选择下面一种来源，在同一个 Bash 终端继续。将归档放在项目内的 `vendor/` 并提交匹配的锁文件，其他机器才能用 `npm ci` 重现。示例创建独立应用，已有项目可以跳过 `npm init -y`，在源码路径中把设置 `APP` 的那一行换成自己的项目绝对路径。

### 从当前源码构建 0.20.0-rc.1

在 UI Kit 源码根目录执行。这里先构建再用 `--ignore-scripts` 跳过重复构建。若没有先执行 `npm run build`，请直接使用 `npm pack`，由 `prepack` 负责构建。

```sh
set -e
APP="$(mktemp -d)/my-agent"
mkdir -p "$APP/vendor"
npm ci
npm run build
VERSION="$(node -p 'require("./package.json").version')"
test "$VERSION" = 0.20.0-rc.1
if [ -d .git ] || [ -f .git ]; then git rev-parse HEAD; fi
npm pack --ignore-scripts --pack-destination "$APP/vendor"
cd "$APP"
UI_PACKAGE="./vendor/shiluyuan-agent-ui-kit-$VERSION.tgz"
test -s "$UI_PACKAGE"
sha256sum "$UI_PACKAGE"
npm init -y
```

使用源码压缩包时请另行记录下载的提交。命令 `sha256sum` 在 macOS 可换成 `shasum -a 256`。有多个构建时，保留每个归档的唯一名称和校验值，避免在同一文件路径上覆盖已锁定的包。复现 Ark 时直接使用 Ark 仓库的 `package.json`、`package-lock.json` 和原始归档执行 `npm ci`，它的文件名可能带有摘要后缀。

### 使用 GitHub Release 0.13.2

先登录 GitHub CLI 并确认有私有仓库读取权限。在新项目的空目录下载 [v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2) 全部附件并检查校验值。已有归档和校验文件时放入 `vendor/`，跳过下载命令。本路径运行原版 starter，专业档与新版双布局请用上方的源码路径。

```sh
set -e
mkdir -p vendor
gh release download v0.13.2 --repo shiluyuan/agent-ui-kit --dir vendor
(cd vendor && sha256sum -c SHA256SUMS)
UI_PACKAGE="./vendor/shiluyuan-agent-ui-kit-0.13.2.tgz"
npm init -y
```

## 选择框架并验证

按应用所用的框架任选一组。已有兼容的框架依赖时只安装 `"$UI_PACKAGE"`，避免升级项目原来的框架。Vue 项目请从 `/vue` 导入，包的默认入口使用 React。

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

执行 `npm ls @shiluyuan/agent-ui-kit --depth=0` 确认安装的是所选版本。打开 `conversation.html` 或执行 `grep -F '提交时附上运行记录。' conversation.html`。看到这句话表示包内事件已通过回放并由框架渲染。生成的是静态 HTML 片段，交互界面还要加载样式、订阅事件并绑定操作。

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

在已安装 React 和 React DOM 的示例项目中运行。请沿用上节的 `KERNEL_DIR`，默认使用本地回显。

```sh
unset KERNEL_BACKEND KERNEL_CONFIG KERNEL_MODEL KERNEL_BIN
npm install --save-dev esbuild@0.25.12
KERNEL_DIR="$KERNEL_DIR" node node_modules/@shiluyuan/agent-ui-kit/examples/starter/server.mjs
```

浏览器打开终端打印的本地地址，发送一段文字并核对回复。当前源码打出的包可在地址后加 `?mode=side` 验证文档侧栏。此演示保存单个会话，重置或关闭进程会丢弃内存记录。运行真实模型前请先阅读[应用配置与权限边界](starter.md)。

## 换成业务系统的实时会话

后端为已登录用户提供历史页、快照和 SSE。以下路径由应用实现。starter 的 `POST /run` 使用 NDJSON，不能直接传给 SSE 适配器。为每个账号和会话创建一次 `sessionSource(id)`，将得到的对象作为 `source` 参数传给页面。切换账号时更换事件源并清空旧视图。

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

上面的 `initialSnapshot: true` 会先读取快照，再从同一游标读取历史增量，最后打开实时流。即使会话为空，服务端也需要返回有效的快照和历史页。可以分别返回 `{"events":[],"cursor":"0"}` 和 `{"events":[],"nextCursor":"0","hasMore":false}`。假设当前会话是 `s-1`，第一条 SSE 帧可以是下面这行数据，末尾须有空行。

```text
data: {"events":[{"version":1,"id":"s-1:1","sequence":1,"sessionId":"s-1","runId":"r-1","createdAt":"2026-11-30T00:00:01Z","type":"run.started","data":{"engine":"codex"}}],"nextCursor":"1"}

```

使用默认 SSE 事件名或 `event: message`。将 `run.started` 等业务类型放在 JSON 内，其他命名 SSE 事件会被忽略。游标过期时返回 HTTP 410 触发快照恢复。收到 401 或 403 后界面清空会话并暂停订阅，原账号恢复权限后可调用 `live.resume?.()`，Vue 使用 `live.value.resume?.()`。更换账号时重建事件源和视图。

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
