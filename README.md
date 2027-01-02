# Agent UI Kit

[![CI](https://github.com/shiluyuan/agent-ui-kit/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/shiluyuan/agent-ui-kit/actions/workflows/test.yml) [![v0.24.0](https://img.shields.io/badge/release-v0.24.0-0969da)](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.24.0) [![MIT](https://img.shields.io/badge/license-MIT-18794e)](LICENSE)

[English](README.en.md) · [Agent Demo 离线演示](demo/agent-demo/README.md) · [快速接入](docs/first-run.md) · [六种项目模板](docs/create-agent.md) · [文档索引](docs/README.md) · [v0.24.0 正式版](docs/releases/v0.24.0.md) · [MIT](LICENSE)

> 这里的 Agent Demo 是 UI Kit 的独立演示。真正的 Ark 产品位于 [shiluyuan/ark-ai](https://github.com/shiluyuan/ark-ai)，不会放在本仓库的 demo 目录中。

[分组会话、回执与单轮分享](docs/conversation-workspace.md) · [个人记忆与回答版本](docs/conversation-workspace.md#个人记忆与回答版本) · [过程粒度与结果组件](docs/turn-display.md)

用 React 或 Vue 3 给产品加一个能处理任务的助手。用户可以在文档旁引用选区、在工作台批准工具调用，也可以离开页面后回来继续查看同一次执行。两个框架共用事件协议和回放逻辑。已有设计系统可以只用 `/core`。

**Agent UI Kit** turns an authorized event stream into a chat, a document sidebar, or a multi-session workspace. Replay a session locally without a model key, then connect your own backend or [Agent Kernel](https://github.com/shiluyuan/agent-kernel). Your server owns access control, persistence, and tool execution.

![自定义 React 数据工作台，左侧是四周的工单统计，右侧助手展开工具调用与汇总结果](docs/images/sidebar.png)

*自定义 React 宿主页，使用合成工单数据。* 左侧列出近四周的趋势和明细。右侧助手先核对字段、查询记录，再汇总出 120 件工单中有 36 件正式投诉，占 30%。

## 离线体验 Agent Demo 工作台

用 Node.js 24.9+、Git、Bash 和 npm 构建[单文件演示](demo/agent-demo/README.md#离线回放)。首次安装依赖需要访问 npm 源或使用完整缓存。已有当前 main 源码时，在仓库根目录从 `npm ci` 开始。

```sh
git clone --branch main https://github.com/shiluyuan/agent-ui-kit.git
cd agent-ui-kit
npm ci
npm run demo:agent
```

用浏览器直接打开 `demo/agent-demo/build/Agent-Demo-Workspace.html`。在渠道周报里选一个渠道看走势，打开「源数据」核对明细，再点输入区的「播放」回放预算追问。页面使用合成数据和两轮预录对话，可离线筛选图表、导出 CSV 和 Markdown，无需启动服务或调用模型。要输入新问题，请按[演示说明](demo/agent-demo/README.md#启动实时对话)启动服务端。

## 统一产品 Demo Hub

在同一源码目录运行以下命令，打开统一的产品级 Demo Hub。无需模型密钥、数据库或 worker。

```sh
npm run demo
```

打开 [127.0.0.1:4173](http://127.0.0.1:4173)。这是唯一的主入口，所有产品 Demo 和能力页面都在同一个前端内切换。`产品 Demo` 页面包含 Agent Demo、Designer、Workbench、Solo Lab、Starter、Workspace 和 Devtools。每个 Tab 直接加载仓库原来的 HTML、CSS、构建产物和交互，统一 Hub 只负责导航，不重新绘制产品页面。其他页面包含产品形态、时间回放、事件映射、Coding / Review、Bot / Fleet、Surface、Kernel Bridge 和配置实验室。Kernel Bridge 会把 Kernel `runtime.event` 经 middleware、HTTP page、SSE 和 `watchConversation` 接入真实 Conversation，fixture 只提供可审计的离线回放数据。

仓库仍保留 `npm run demo:designer`、`npm run demo:workbench`、`npm run demo:solo` 和 `npm run demo:agent` 作为兼容性调试入口。日常查看产品 Demo 只需要打开统一 Hub，不需要分别启动这些页面。

要看 React 和 Vue 3 对同一份数据的呈现，按 Ctrl+C 后运行 `npm run demo:designer`。在[配置器](docs/designer.md)切换框架、调整排版与折叠方式，导出的 JSON 可交给[项目生成器](docs/studio.md)。

<details>
<summary>查看桌面和手机上的组件效果</summary>

下图是仓库的桌面回归缩略图。从左到右依次为空会话、流式回复、工具结果和等待审批。每种外观都有 React、Vue 两行。

![桌面回放，依次展示首页、气泡、文档流和深色工作台](test/visual/baseline/Desktop.png)

[手机布局](test/visual/baseline/Mobile.png) · [检索、复制、工具进度和音频卡](test/visual/baseline/Desktop-features.png) · [手机功能卡](test/visual/baseline/Mobile-features.png) · [生成全尺寸对照报告](docs/template-visuals.md)

</details>

## 按产品选择起点

| 产品 | 从这里开始 | 接入时先验证 |
| --- | --- | --- |
| 独立聊天或客服助手 | [主对话](docs/starter.md) · `chat` | 发两条消息，刷新后检查顺序和内容 |
| 编辑器、报表或数据详情页 | [React 和 Vue 侧栏](docs/agent-panel.md) · `sidebar`、`floating` | 引用选区，调宽或收起面板，切到主对话后草稿仍在 |
| 文档改写工具 | [选区改写](docs/create-agent.md) · `copilot` | 预览差异、确认写回范围、撤销修改 |
| 多会话工作台 | [三栏布局](docs/integration.md#三栏工作台) · `workspace` | 切换会话，检查消息、审批和停止按钮归属 |
| 多角色并行评审 | [并行讨论](docs/create-agent.md#生成多会话工作台或多助手产品) · `multi-agent` | 分别追问、取消和重试，检查成员可见范围 |
| 自有设计系统或其他框架 | [仅使用状态层](docs/first-run.md#仅使用状态层) · `/core` | 用回放与增量订阅生成一致的时间线 |

需要实际收发消息时，在 Linux x86_64 上按[创建项目](docs/create-agent.md#第一次创建)启动本地回显。六个模板均可选 `--framework react` 或 `--framework vue`。前四个模板默认在内存中保存会话，添加 [`--durable` 和配套依赖](docs/single-agent.md)可用 SQLite 恢复会话、记忆和分支。工作台和并行讨论默认持久化已受理的消息。

## 先选版本

| 用途 | 版本与来源 |
| --- | --- |
| 源码候选 | 当前 main 为 [`0.25.0-rc.3`](docs/releases/v0.25.0-rc.3.md)。按[源码构建说明](docs/first-run.md#从源码构建)打包，记录实际提交和摘要。使用[活动流投影](docs/activity-stream.md)和[立即插入](docs/followup-queue.md#当前执行中的立即插入)请选这一版 |
| 联调 Kernel 候选版 | 生成项目时显式传 `--kernel-rc`，使用 [Worker 和 Client 0.8.0-rc.5、Host 0.6.0-rc.5](docs/create-agent.md#从源码联调-kernel-候选版) |
| 安装正式版 | UI Kit `0.24.0`，按[安装说明](docs/first-run.md#准备安装包)校验 GitHub Release 附件。历史演示命令见[该版本说明](docs/releases/v0.24.0.md#先看效果) |
| 使用 Host SDK | `@shiluyuan/agent-host@0.5.0` 配套 `@shiluyuan/agent-kernel-client@0.7.0`，详见[兼容性清单](cli/compatibility.json) |
| 本地执行 | 使用 [Agent Kernel v0.7.0](https://github.com/shiluyuan/agent-kernel/releases/tag/v0.7.0) 的 Linux x86_64 Rust worker。轻量示例可直接用发行包内的客户端 |
| 保留原版单页应用 | [v0.13.2](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.2) · [旧版启动方式](docs/starter.md#路线-b--使用原版单页示例) · [升级与回退](docs/releases/v0.24.0.md#升级与回退) |

要还原 [Ark](https://github.com/shiluyuan/ark-ai) 的行为，请在对应提交执行 `npm ci`，保留其 `vendor/agent` 和锁文件。源码、发行包和产品中锁定的归档可能不同，复现时记录提交和 SHA-256。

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

**Vue 3** 使用 `@shiluyuan/agent-ui-kit/vue` 的 `Conversation`、`PendingList`、`RunTree` 和 `ActivityStream`。需要细粒度布局时，再使用 `useTimeline` 和独立卡片。直接复制 [Vue 单文件组件](docs/first-run.md#换成业务系统的实时会话)，或查看两套框架的[完整工作台](docs/integration.md#三栏工作台)和[助手侧栏](docs/agent-panel.md)。

## 进阶用法

当前架构以四层为边界。Runtime Adapter 接收 Kernel 或 AG-UI 事实，Core 负责可回放状态，Surface Runtime 负责动态 UI，Profile Resolver 负责产品形态和展示策略。详见[当前架构状态](docs/status-current.md)、[Runtime 到 UI 契约](docs/runtime-to-ui.md)、[Surface Runtime](docs/surface-runtime.md)和[Profile System](docs/profile-system.md)。

- **把执行过程交给用户检查**　用[四档过程](docs/presentation.md)控制信息密度，在[问答和逐项审阅](docs/decisions.md)中收集决定。`WorkDetails` 的 [`showTimeline` 和 `showDependencies`](docs/work-details.md)可展示步骤耗时与上下游依赖。
- **让用户继续上次的任务**　从[两轮演练](docs/solo-lab.md)了解工具权限、版本化产物和中断恢复。需要跨设备接着编辑时，按[草稿同步](docs/draft-sync.md)接入自己的读写服务。
- **定制产品外观**　选择[事件与布局](docs/product-profiles.md)，调整[字号和间距](docs/typography.md)，用 [`--design`](docs/studio.md)把配置带入新项目。
- **接入现有后端**　对照[模块地图](docs/modules.md)、[协议与恢复](docs/protocol.md)、[AG-UI 适配](docs/ag-ui-recovery.md)和[多产品示例](docs/product-flows.md)。服务端先鉴权、过滤、持久化，再向浏览器发送可见事件。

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
CHROMIUM_PATH=/usr/bin/chromium npm run test:agent
CHROMIUM_PATH=/usr/bin/chromium node test/browser.mjs
CHROMIUM_PATH=/usr/bin/chromium node test/presentation-browser.mjs
```

先安装源码依赖。浏览器测试需要可启动的 Chromium，可替换为本机的绝对路径。跨仓测试另需 Linux worker，按[贡献与验证命令](docs/contributing.md)准备。

[文档索引](docs/README.md) · [事件协议和恢复](docs/protocol.md) · [视觉回归](docs/template-visuals.md) · [验收记录](docs/acceptance.md)

[验证全部模板](docs/create-agent.md#验证全部模板) · [本地事件调试器](docs/devtools.md) · [单 Agent 验收计划](docs/single-agent-upgrade.md) · [产品联合验收](test/product-matrix.md) · [宿主模块验收](test/consumers.md)
