# Agent UI Kit

[跨设备草稿同步](docs/draft-sync.md) · [产物编辑、工具权限与运行诊断](docs/solo-lab.md#工作台与侧栏接入) · [单 Agent 两轮演练](docs/solo-lab.md) · [升级计划与验收](docs/single-agent-upgrade.md)

[组件、配置继承与 --design 生成项目](docs/studio.md) · [AG-UI 一致性与重连](docs/ag-ui-recovery.md)

[可视化配置器与紧凑中文工作台](docs/designer.md) · 在仓库根目录运行 `npm run demo:designer`，预览 React 或 Vue 3，调整事件、排版、折叠与配色，导出 JSON。

[按产品选择事件、折叠与工作台排版](docs/product-profiles.md) · 包含 10、20、30、32 种事件配置，AG-UI 1.0 接入表，以及 React 和 Vue 3 的回放示例。

[按产品和伙伴设置排版](docs/typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

[单 Agent 持久化接入](docs/single-agent.md) · 给主对话、侧栏、浮窗和编辑助手增加 `--durable` 即可启用会话恢复、记忆和分支。以下单会话说明默认使用轻量模式。

**[用 React 或 Vue 3 创建独立项目](docs/create-agent.md)**。选择主对话、侧栏、浮窗、Copilot 改写、多会话工作台或多 Agent 并行讨论。生成器随 UI Kit 提供，无需安装 Ark。用 `npm run dev:inspect` 打开[本地事件调试器](docs/devtools.md)。

用 React 或 Vue 3 搭建 Agent 聊天和任务界面。打开同一份会话，用户可以看回答、批准工具调用、展开任务依赖、查看交付文件。服务端运行 Agent、保存事件并校验权限，UI Kit 负责把授权过的事件变成可交互的界面。

[从空目录启动网页](docs/starter.md) · [接入已有应用](docs/first-run.md) · [React 与 Vue 助手侧栏](docs/agent-panel.md) · [模块与公开接口](docs/modules.md) · [文档索引](docs/README.md) · [MIT 许可证](LICENSE)

## 按产品选择起点

| 要做的产品 | 从哪里开始 | 接到自己的服务 |
| --- | --- | --- |
| 类似 Ark 的多会话工作台 | [主对话与三栏工作台](docs/integration.md)，用 `AgentShell` 安排会话导航、聊天和任务检查区 | 宿主负责路由、群聊成员、后台任务与授权，按会话提供历史和实时事件 |
| 嵌入编辑器、数据页的侧栏对话 | [可收起、调宽、切换主区域的 AgentPanel](docs/agent-panel.md)，先看下方双布局示例 | 复用当前页面的身份与选区授权，保持同一个输入框和订阅 |
| 文档内改写或浮动助手 | [Copilot 和浮窗](docs/create-agent.md) | 仅发送选区与指令，确认版本和范围后再写回 |
| 多个角色独立分析 | [并行讨论](docs/create-agent.md) | 分别授权成员、限制预算，按成员取消和重试 |
| 已有设计系统或其他框架 | [仅使用状态层](docs/first-run.md#仅使用状态层)，从 `/core` 导入事件归约与选择器 | 服务端[转换运行时事件](docs/adapters.md)，前端负责自己的渲染器 |

## 先选版本

| 来源 | UI Kit | 取得方式与适用范围 |
| --- | --- | --- |
| 当前源码 | `0.24.0-rc.3` | 从签出的提交打包，支持[四档过程](docs/presentation.md)、[多字段问答和逐项审阅](docs/decisions.md)及六种项目模板 |
| [Ark](https://github.com/shiluyuan/ark-ai) | `0.19.0-rc.1` | 复现 Ark 时在 Ark 根目录执行 `npm ci`，使用它的 `vendor/agent` 和锁文件。内容由该提交的归档决定 |
| [私有 GitHub Release v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2) | `0.13.2` | [下载与校验](docs/first-run.md#准备安装包)，可运行原版单页示例。[版本说明和回退](docs/releases/v0.13.2.md) |

同一版本号下，示例、文档和实现可能随源码提交变化。需要完整复现时，同时记录提交、归档校验值与应用锁文件。不要用旧 Release 覆盖 Ark 锁定的归档。Kernel Linux worker 的版本和 Node 客户端版本各自核对，见[版本与启动方式](docs/starter.md)。

[验证 12 种模板](docs/create-agent.md#验证全部模板) · [升级和回退](https://github.com/shiluyuan/agent-ui-kit/blob/main/test/product-matrix.md) · [Loom、MRI、Tower 原生模块验收](https://github.com/shiluyuan/agent-ui-kit/blob/main/test/consumers.md)

## 先看界面，再接真实 worker

使用 Node.js 24 和 npm。在已取得读取权限的 UI Kit 源码根目录执行。

```sh
npm ci
npm run demo
```

打开 [127.0.0.1:4173](http://127.0.0.1:4173) 试用气泡、文档和三栏工作台。此预览使用示例事件，无需模型密钥。按 Ctrl+C 退出。

要真实收发消息，在 Linux x86_64 上按[应用示例](docs/starter.md)准备 Agent Kernel 0.6.4。将下面的路径改为发行包解压目录。使用本地回显即可验证消息、取消与恢复，不消耗模型额度。

```sh
unset KERNEL_BACKEND KERNEL_CONFIG KERNEL_MODEL KERNEL_BIN
KERNEL_DIR=/absolute/path/to/agent-kernel-0.6.4-linux-x86_64 npm run starter
```

- [主对话](http://127.0.0.1:4180/) 发送消息后刷新，检查本地进程内的历史。
- [文档与右侧助手](http://127.0.0.1:4180/?mode=side) 选择左侧文字后点击「引用选区」，核对草稿再发送。拖宽、收起或切换主对话时草稿保留。

已有 React 或 Vue 工程可以直接[打包并安装](docs/first-run.md)。使用 `npm pack` 的本地归档，无需配置 npm scope。Vue 项目从 `/vue` 导入，默认入口使用 React。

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
      tokens={{ fontSizeBody: 14, accentColor: "#21647e", borderRadius: 4 }}>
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
| 工具与产物 | [工具卡片](docs/tool-cards.md) · [模型卡片与版本对比](docs/model-cards.md) · [用户扩展与单轮选择](docs/extensions.md) · [Bot 能力中心](docs/capability-center.md) |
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
