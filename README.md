# Agent UI Kit

为应用接入 Agent 对话、工具过程、授权、问答、后台任务、产物和子 Agent。宿主提供有序事件和操作回调。一个项目可以只显示对话，另一个项目可以为同一条事件流展示完整的工具和任务面板。

## 本地运行与安装

需要 Node.js 20.19 或更高版本。React 入口支持 18.3 和 19，Vue 入口支持 3.3 及以上的 Vue 3 版本。Git 仓库包含源代码与依赖锁文件。

```sh
npm ci
npm test
npm run demo
# 在另一个项目使用 npm pack 生成的 tgz
npm pack
```

打开 `http://127.0.0.1:4173`，试用中英文案、字号、颜色、审批与输入框。示例内的交互由本地宿主响应。对接产品时将操作回调换成自己的 API。

```tsx
import {AgentUI, Conversation, zhCN} from '@shiluyuan/agent-ui-kit';
import {replayEvents} from '@shiluyuan/agent-ui-kit/core';
import '@shiluyuan/agent-ui-kit/styles.css';

const state = replayEvents(sessionId, authorizedEvents);
<AgentUI labels={zhCN} theme="light" density="compact"
  tokens={{fontFamily:'Inter, system-ui, sans-serif', fontSizeBody:15,
           accentColor:'#21647e', borderRadius:4}}
  display={{tools:'summary', reasoning:'hidden', usage:'hidden'}}>
  <Conversation state={state} actions={hostActions} capabilities={{resolveApproval:true}}/>
</AgentUI>;
```

| 入口 | 能力 |
| --- | --- |
| `/core` | 无 DOM 的事件校验、不可变批次归约、分页、恢复、监听与取消订阅 |
| `/react` 或默认入口 | 主题容器、会话、工具卡、待处理请求、输入框、子 Agent 树和实时 Hook |
| `/vue` | Vue 3 响应式会话、共享视图选择器、主题和独立事件卡 |
| `/adapters/ark`、`/adapters/loom`、`/adapters/mri` | Ark 消息与任务、Loom 和 MRI 原生工具与归档 |
| `/adapters/ekko`、`/adapters/orca` | Ekko 的版本化计划和 Orca 的结构化工具状态 |
| `/adapters/kernel` | 将授权的 Kernel 事实投影为 UI 事件草稿，宿主事务分配 ID 与序号 |
| `/adapters/ag-ui` | 显式与紧凑格式的消息、工具、Run、子 Agent，以及可扩展的中断和活动映射 |
| `/adapters/openmausbot` | OpenMausBot 的公开正文、工具、运行状态和授权命令输出 |
| `/styles.css`、`/schema` | 组件局部样式与机器可读 v1 事件契约 |

每个宿主可单独控制字体、字号、行高、语义色、边框、圆角、密度、卡片间距和列宽。长度接受 CSS 字符串或以像素计的数值。操作需要宿主显式提供对应回调和能力，提交后以持久事件确认。宿主负责传输鉴权、幂等写入、任务调度与产物授权。

`npm run test:browser` 使用已安装的 Chromium 浏览器，可用 `CHROMIUM_PATH` 指定可执行文件。集成测试覆盖小屏宽度、真实点击、主题与 CSS 字号、发送消息、审批和后台任务。发布时运行 `npm pack` 并在目标应用安装生成的包。

[事件目录与示例](docs/events.md) · [主题参数](docs/theming.md) · [重放和重连](docs/protocol.md) · [适配器边界](docs/adapters.md)

## 与 Rust Kernel 一起验证

将两个仓库放在同一目录，在 Kernel 仓库执行 `cargo build --locked`，然后在本仓库运行以下命令。测试会启动 Rust worker、一个临时 SQLite 宿主、SSE 服务和 Chromium。浏览器实际处理两张同时到达的权限卡，并在刷新后重新读取已提交的会话。

```sh
npm run build
KERNEL_REPO=../agent-kernel CHROMIUM_PATH=/usr/bin/chromium node test/interop.mjs
```

指定 `KERNEL_E2E_CONFIG` 和 `KERNEL_MODEL` 可改用账号下的 Codex 完成真实模型到浏览器的验收。本次已用 Codex 0.147.0 和 gpt-5.6-luna 验证。打包后的 UI Kit 也已分别安装到 React 18.3.1、19.2.0 的独立宿主，验证公共入口与服务端渲染。

[Loom 与 Ark 接入指南](docs/host-scenarios.md)

[工作区输出、模型与模式选择、附件接入示例](docs/external-apps.md)

## Vue 3 宿主

Vue 3.3 及以上可从 `@shiluyuan/agent-ui-kit/vue` 引入 `useConversation`、`AgentUI` 和 `ApprovalCard`。组件内调用 `useConversation({ sessionId: () => props.sessionId, source })`，通过返回的 shallow ref 读取 `live.value.state` 和连接状态。React 与 Vue 共用事件归约、去重、检查点以及主题参数。Vue 可用 useTimeline 获取与 React 一致的分组、分页和待办，消息、任务和 diff 可以用宿主自己的模板展示。

给审批卡传入 `sessionId`、对应的 `entry` 和宿主的 `resolveApproval` 回调。组件根据持久事件确认选项，网络错误后重试同一选项使用同一个 clientRequestId。[Vue 接入示例](test/vue-group-app.mjs)和[双 Agent 浏览器验收](test/vue-group.mjs)包括重连和按 runId 分发审批。

Vue 还提供 `InteractionCard`、`ReasoningCard`、`ToolCallCard` 和 `ArtifactCard`。每张卡可单独引入，可通过容器设置显示模式、文案及主题，也可传插槽替换工具结果。Loom 与 MRI 的接入方可从 `/adapters/loom` 和 `/adapters/mri` 导入纯映射函数。[Vue 卡片和宿主接入](docs/host-scenarios.md)

[按应用选择事件视图](docs/presentation.md) · 同一份会话可以配置成简洁聊天、详细工作台或自定义产物视图。
