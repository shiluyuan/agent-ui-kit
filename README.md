# Agent UI Kit

用 React 或 Vue 3 搭建 Agent 聊天和任务界面。打开同一份会话，用户可以看回答、批准工具调用、展开任务依赖、查看交付文件。服务端运行 Agent、保存事件并校验权限，UI Kit 负责把授权过的事件变成可交互的界面。

[下载 v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2) · [从零搭建应用](docs/starter.md) · [安装到现有项目](docs/first-run.md) · [模块与公开接口](docs/modules.md) · [0.13.2 版本说明与回退](docs/releases/v0.13.2.md) · [MIT 许可证](LICENSE)

源码版 0.14.0 支持[极简、标准、详细和专业四档过程展示](docs/presentation.md)，新增[多字段问答、协作分工、逐项审阅和 A2UI 表单适配](docs/decisions.md)。要试用这些功能，在项目根目录执行 `npm ci && npm run build && npm pack --ignore-scripts`。下方下载示例指向上一正式版。

## 下载并运行

用 Node.js 24 和已登录的 GitHub CLI，在空目录执行。UI Kit 通过私有 GitHub Release 分发，需要仓库读取权限。若已取得授权分发的归档和校验文件，跳过下载命令即可。

```sh
gh release download v0.13.2 --repo shiluyuan/agent-ui-kit
sha256sum -c SHA256SUMS
npm init -y
npm install ./shiluyuan-agent-ui-kit-0.13.2.tgz react@19 react-dom@19
node node_modules/@shiluyuan/agent-ui-kit/examples/replay.mjs react
```

输出的 HTML 里出现「提交时附上运行记录。」就跑通了第一条会话。Vue 项目安装同一归档和 `vue@3`，将回放参数改为 `vue`。使用归档无需配置 npm scope 或模型账号。

继续搭建可发消息的网页时，在 Linux 上准备好 Agent Kernel 0.6.4 和上面示例所用的 React 依赖，将下面的目录替换为解压目录，详见[应用示例](docs/starter.md)。

```sh
npm install --save-dev esbuild@0.25.12
KERNEL_DIR=/absolute/path/to/agent-kernel node node_modules/@shiluyuan/agent-ui-kit/examples/starter/server.mjs
```

## 从源码开发

在 UI Kit 源码根目录运行。只看界面用 `npm run demo`，连接本地 worker 时用 `KERNEL_DIR=/absolute/path/to/agent-kernel npm run starter`。

```sh
npm ci
npm run demo
```

打开 [http://127.0.0.1:4173](http://127.0.0.1:4173)，切换气泡、文档和三栏工作台，试用审批、字体和颜色。按 Ctrl+C 停止。需要把当前源码交给其他项目时可执行 `npm pack`，生成本地安装包。

| 你的目标 | 下一步 | 如何确认成功 |
| --- | --- | --- |
| 用真实 worker 收发消息 | 在 Linux 上按[应用示例](docs/starter.md)准备 Kernel 0.6.4，运行上述 starter 命令 | 在浏览器发送消息，收到本地 Agent 的回显 |
| 给现有 React 或 Vue 应用加对话 | [从源码打包，在空项目中安装](docs/first-run.md) | 包内回放程序输出包含「提交时附上运行记录。」的 HTML |
| 使用自有设计系统 | [只接入 core](docs/first-run.md#仅使用状态层) | 在 Node 中读到会话序号和消息正文，无需安装 UI 框架 |
| 接入现有 Agent 服务 | [适配运行时事件](docs/adapters.md)，再实现[历史、快照和实时订阅](docs/first-run.md#换成业务系统的实时会话) | 刷新页面后能接着看同一会话，重复事件不重复显示 |

## 在页面中显示会话

以下 React 组件接收宿主已授权的会话 ID 和事件源。为同一个用户和会话保持 `source` 引用稳定，切换账号时更换事件源。参见[完整事件源和 Vue 示例](docs/first-run.md#换成业务系统的实时会话)。

```tsx
import { AgentUI, Conversation, useConversation, zhCN } from "@shiluyuan/agent-ui-kit/react";
import type { EventSourceAdapter } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

export function Chat({ sessionId, source }: { sessionId: string; source: EventSourceAdapter }) {
  const { state, connection } = useConversation({ sessionId, source });
  return (
    <AgentUI preset="compact" labels={zhCN}
      display={{ tools: "summary", artifacts: "card" }}
      tokens={{ fontSizeBody: 15, accentColor: "#21647e", borderRadius: 4 }}>
      <Conversation state={state} connection={connection} />
    </AgentUI>
  );
}
```

这段代码只读。要发送消息、审批、取消执行或打开指定版本的产物，请绑定[宿主操作和能力声明](docs/integration.md)。每次操作仍由服务端重新鉴权和去重。

## 按产品需要选模块

| 功能 | 入口 |
| --- | --- |
| 聊天、侧栏与工作台 | [外观与插槽](docs/appearance.md) · [字体、颜色与密度](docs/theming.md) · [助手侧栏](docs/agent-panel.md) |
| 流式回复与历史恢复 | [事件目录](docs/events.md) · [展示预设](docs/presentation.md) · [回复缓冲](docs/live-buffer.md) · [历史分页](docs/history-pages.md) |
| 工具与产物 | [工具卡片](docs/tool-cards.md) · [模型卡片与版本对比](docs/model-cards.md) · [用户扩展与单轮选择](docs/extensions.md) |
| 并行工作与审批 | [任务来源、步骤与依赖图](docs/work-details.md) · [工作流进度](docs/workflow.md) · [伙伴状态](docs/agent-presence.md) · [待办](docs/account-inbox.md) · [跟进队列](docs/followup-queue.md) |
| 运行时与产品接入 | [Agent Kernel](https://github.com/shiluyuan/agent-kernel) · [适配器](docs/adapters.md) · [Loom、Tower、MRI 和 Blender 示例](docs/product-flows.md) |

## 开发和验证

```sh
npm test
CHROMIUM_PATH=/usr/bin/chromium node test/browser.mjs
CHROMIUM_PATH=/usr/bin/chromium node test/presentation-browser.mjs
```

先安装源码依赖。浏览器测试需要可启动的 Chromium，可替换为本机的绝对路径。跨仓测试另需 Linux worker，按[贡献与验证命令](docs/contributing.md)准备。

[文档索引](docs/README.md) · [事件协议和恢复](docs/protocol.md) · [视觉回归](docs/template-visuals.md) · [验收记录](docs/acceptance.md)

### 查看执行时间与依赖范围

React 与 Vue 的 `WorkDetails` 均可开启 `showTimeline`。提供每一步的 `startedAt`（UTC，`Date.toISOString()`）和完成后的 `durationMs`。执行中由宿主传入 `nowMs`，离线时省略以停止估算。默认展示 UTC，也可传入 `timeZone="Asia/Shanghai"`。时间线按开始时间排序，横条共用同一刻度。历史数据缺少起点时保留在步骤列表，不虚构执行时间。最多支持 48 步。

开启 `showDependencies` 后，点选依赖图中的节点可查看所需的上游步骤和受影响的下游范围，包括跨层依赖。高亮只表示依赖关系。执行恢复仍由宿主控制，可传入 `retryLabel` 和 `onRetryStep` 打开恢复确认界面。传给组件的日志、详情与证据均须先由宿主完成授权检查和脱敏。
