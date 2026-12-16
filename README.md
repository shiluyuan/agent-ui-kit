# Agent UI Kit

[下载 v0.13.1](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.1) · [安装与验收](docs/first-run.md) · [版本说明与回退](docs/releases/v0.13.1.md) · [MIT 许可证](LICENSE)

用同一份 Agent 事件流构建不同的产品界面。一个聊天入口只显示回复、待办和产物，开发工作台可以展开公开推理摘要、工具参数与结果、计划、命令输出及代码差异。React 和 Vue 使用同一套事件协议、归约器和视图配置。

[从搜索首页到三栏工作台：React 和 Vue 外观配置](docs/appearance.md) · [用户扩展的注册、启停与按次选择](docs/extensions.md)

## 当前源码中的可选能力

- [Loom、Tower、MRI Data Agent 与 Blender Pilot 的事件接入和回放](docs/product-flows.md)支持[主对话和助手侧栏切换](docs/agent-panel.md)。
- [任务来源与执行步骤](docs/work-details.md)可独立展示引用摘录、并行分工、工具证据和重试入口。
- [角色状态](docs/agent-presence.md)、[账户待办](docs/account-inbox.md)与[跟进消息队列](docs/followup-queue.md)提供 React 和 Vue 组件。宿主负责授权、持久化和操作去重。
- [任务生命周期](docs/lifecycle.md)与[事件展示](docs/presentation.md)说明如何处理重试、委派、未完成计划和来源各异的工具状态。
- [大历史分页](docs/history-pages.md)让客户端按窗口恢复会话。[旧版 ACP 记录恢复](docs/acp-recovery.md)供宿主核查历史异常。

这些新增接口随源码提供，安装上方已发布的归档时请以对应版本文档为准。

## 工具结果和多任务进度

当前源码提供两项可选接入。已有应用可以沿用原有渲染逻辑。

- [交互式工具卡片](docs/tool-cards.md)支持可排序的分页表格、图表、文件、网页和业务自定义结果。由宿主按工具名注册，并负责校验用户打开资源的权限。
- [工作流进度](docs/workflow.md)把 Agent Kernel 的已提交快照转为现有活动事件。React 和 Vue 可以通过同一份会话日志重放，浏览器无需访问 worker 或获取原始结果引用。

## 第一次使用

现有 React 或 Vue 工程可以安装 npm 归档。用 Node.js 24 按照[空项目接入指南](docs/first-run.md)执行，几条命令即可从包内样例生成会话 HTML；如果已有 Agent Kernel 的执行日志，也可以直接渲染真实回复。源码开发可先启动交互式示例。

```sh
npm ci
npm run demo
```

打开 http://127.0.0.1:4173，可在气泡、文档和三栏工作台间切换，并试用审批、字体和颜色。在可访问仓库的环境运行 `npm pack`，或从 [GitHub Release](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.13.1) 下载带校验和的归档。安装到另一个应用时使用 `npm install /path/to/shiluyuan-agent-ui-kit-0.13.1.tgz`。UI 库面向 Node.js 20.19+、React 18.3 / 19、Vue 3.3+，SQLite 联调示例使用 Node.js 24。

## 为一个应用选事件

下面是一个可以嵌入 React 页面的实时会话。sessionId 和稳定的 source 来自业务宿主；[三个 HTTP 读取入口的示例](docs/first-run.md)给出 source 的具体实现。需要用户批准或回答时，给 Conversation 传入宿主的 actions 和 capabilities。

```tsx
import { AgentUI, Conversation, useConversation, zhCN } from "@shiluyuan/agent-ui-kit/react";
import type { EventSourceAdapter } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

export function Chat({sessionId, source}: {sessionId: string; source: EventSourceAdapter}) {
  const {state, connection} = useConversation({sessionId, source});
  return (
    <AgentUI preset="compact" labels={zhCN}
      display={{tools: "summary", artifacts: "card"}}
      tokens={{fontSizeBody: 15, accentColor: "#21647e", borderRadius: 4}}>
      <Conversation state={state} connection={connection} />
    </AgentUI>
  );
}
```

| 产品需要 | 接入方式 |
| --- | --- |
| 简洁聊天、详细工作台、只看产物 | 选择 compact / standard / detailed，再用 display.entries 选事件类型，或逐类指定展开方式 |
| Vue 3 或自有设计系统 | 从 /vue 引入 AgentUI、useConversation 和 useTimeline。可单独选用工具卡、公开摘要、审批、问答和产物卡；宿主用自己的模板安排布局 |
| 审批和问答统一进收件箱 | 将 approvals / interactions 设为 host，使用 PendingList 或 Vue 的 inbox 显示待办，并绑定宿主操作 |
| 现有 Agent 平台接入 | 使用对应的来源适配器或自己将授权事件映射到 v1 契约。宿主决定可以对当前会话发布哪些内容 |

[视图配置与完整选项](docs/presentation.md) · [字体、颜色、间距和主题](docs/theming.md) · [事件目录](docs/events.md)

## 接上后端

业务服务执行 Agent、确认工具与任务的业务结果、持久化事件，再通过历史页、快照和 SSE 供前端读取。发送消息、审批、取消、打开产物均通过业务服务。事件回放可恢复 UI；业务操作的幂等与资源授权由宿主负责。

| 包入口 | 用途 |
| --- | --- |
| /core | 校验事件、回放、检查点、连接恢复和视图选择，可单独使用 |
| /react 或默认入口、/vue、/styles.css | 框架绑定和局部样式 |
| /adapters/kernel、/adapters/ag-ui | Rust Kernel 事实与受支持 AG-UI 事件的映射 |
| /adapters/ark、/adapters/loom、/adapters/mri | Ark 消息和后台任务、Loom 与 MRI 工具和原生归档 |
| /adapters/ekko、/adapters/orca、/adapters/openmausbot | Ekko 版本化计划、Orca 结构化工具、OpenMausBot 公开消息和工具生命周期 |
| /schema | UI 事件的机器可读 JSON Schema |

[宿主接入与操作签名](docs/integration.md) · [重放、游标和故障恢复](docs/protocol.md) · [适配器覆盖范围](docs/adapters.md) · [配套 Rust Kernel](https://github.com/shiluyuan/agent-kernel)

## 验证与开发

```sh
npm ci
npm test
CHROMIUM_PATH=/usr/bin/chromium node test/browser.mjs
CHROMIUM_PATH=/usr/bin/chromium node test/presentation-browser.mjs
```

跨仓库测试会启动 Linux Rust worker、SQLite 宿主、SSE 和 Chromium；真实模型测试另行注入凭据。验收分别记录了框架版本、并发审批、后台任务、恢复、外部项目的具体接入点和部署边界。[文档索引](docs/README.md) · [贡献与验证命令](docs/contributing.md) · [验收记录](docs/acceptance.md)

[模板接入示例与 84 个画面的截图回归](docs/template-visuals.md) · [长会话分页与阅读位置](docs/presentation.md) · [Vue 可选 Markdown 正文](docs/appearance.md)

[按阶段切换事件视图](docs/presentation.md#按运行阶段切换展示) · [提示词参数、扩展依赖与本轮选择](docs/extensions.md#一次运行的选择)

React 和 Vue 可以在同一扩展目录中设置各 Bot 的默认工具、MCP、Skill 和提示词，并允许单轮覆盖。参见[扩展管理与 Bot 默认值](docs/extensions.md)。

[可选模型卡片](docs/model-cards.md)支持按应用生成组件说明，并用 React 或 Vue 展示可恢复的产物版本对比。
