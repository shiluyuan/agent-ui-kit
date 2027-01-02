# Agent UI Kit 开发文档

[Agent Demo 离线工作台](../demo/agent-demo/README.md) · 用 Bash 在 UI Kit 源码根目录执行 `npm ci` 和 `npm run demo:agent`，用浏览器打开 `demo/agent-demo/build/Agent-Demo-Workspace.html`。可回放两轮对话、筛选渠道数据、导出周报。浏览器验证见[开发与验证](contributing.md)。

[分组会话、回执与单轮分享](conversation-workspace.md) · [过程粒度和专业结果组件](turn-display.md)

[跨设备草稿同步](draft-sync.md) · [产物编辑、工具权限与运行诊断](solo-lab.md#工作台与侧栏接入) · [单 Agent 两轮演练](solo-lab.md) · [升级计划与验收](single-agent-upgrade.md)

[组件、配置继承与 --design 生成项目](studio.md) · [AG-UI 一致性与重连](ag-ui-recovery.md)

[统一产品 Demo Hub](../README.md#统一产品-demo-hub) · 在仓库根目录运行 `npm run demo`，在一个页面内查看产品形态、时间回放、事件映射、Coding / Review、Bot / Fleet、Surface、Kernel Bridge 和配置实验室。

[可视化配置器与紧凑中文工作台](designer.md) · 在仓库根目录运行 `npm run demo:designer`，预览 React 或 Vue 3，调整事件、排版、折叠与配色，导出 JSON。该命令保留为独立调试入口。

[按产品选择事件、折叠与工作台排版](product-profiles.md) · 包含 10、20、30、32 种事件配置，AG-UI 1.0 接入表，以及 React 和 Vue 3 的回放示例。

[按产品和伙伴设置排版](typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

[当前架构状态](status-current.md) · [Runtime 到 UI 契约](runtime-to-ui.md) · [Surface Runtime](surface-runtime.md) · [Profile System](profile-system.md) · [当前兼容清单](compatibility-current.md) · [当前验收入口](acceptance-current.md)

[单 Agent 持久化接入](single-agent.md) · 给主对话、侧栏、浮窗和编辑助手增加 `--durable` 即可启用会话恢复、记忆和分支。以下单会话说明默认使用轻量模式。

**[用 React 或 Vue 3 创建独立项目](create-agent.md)**。选择主对话、侧栏、浮窗、Copilot 改写、多会话工作台或多 Agent 并行讨论。生成器随 UI Kit 提供，无需安装 Ark。用 `npm run dev:inspect` 打开[本地事件调试器](devtools.md)。

当前 `main` 为[源码候选版 0.25.0-rc.3](releases/v0.25.0-rc.3.md)。接入[实时活动](activity-stream.md)和[立即插入本轮](followup-queue.md#当前执行中的立即插入)时，按[候选版组合](create-agent.md#从源码联调-kernel-候选版)准备 Kernel、Client 与 Host。

现有稳定项目可继续使用[正式版 0.24.0](releases/v0.24.0.md)，按[安装说明](first-run.md#准备安装包)校验归档。使用 [v0.13.2](releases/v0.13.2.md) 的项目请按归档内的说明运行单页示例。

## 选一条接入路径

| 你已具备的条件 | 建议顺序 |
| --- | --- |
| 准备搭建类似 Ark 的工作台 | [本地跑通主对话](starter.md) → [绑定业务 API 与工作台](integration.md) → [任务、审批和产物](presentation.md) |
| 给已有产品增加对话侧栏 | [本地文档与侧栏](starter.md) → [React 与 Vue 的侧栏、浮层和主区域](agent-panel.md) → [事件与动作契约](integration.md) |
| 还没有 Agent 服务 | [运行带 Kernel 的应用](starter.md) → [了解模块边界](modules.md) → [接入自己的业务操作](integration.md) |
| 已有 React 或 Vue 页面 | [打包、安装与回放](first-run.md) → [接上实时事件](first-run.md#换成业务系统的实时会话) → [定制界面](appearance.md) |
| 已有运行时或私有设计系统 | [事件目录](events.md) → [适配来源](adapters.md) → [状态、重放和重连](protocol.md) |
| 准备更新已部署的应用 | [归档和版本核对](first-run.md#准备安装包) → [正式版变更与回退](releases/v0.24.0.md#升级与回退) → [验证命令](contributing.md) → [验收记录](acceptance.md) |

## 组件与展示

| 要做的事 | 文档 |
| --- | --- |
| 把会话切换为聊天、文档、工作台或助手侧栏 | [外观与插槽](appearance.md) · [助手侧栏](agent-panel.md) · [主题参数](theming.md) · [模板预览](template-visuals.md) |
| 按场景选择消息、进度和产物 | [四档过程与选择器](presentation.md) · [问答、分工和逐项审阅](decisions.md) · [任务生命周期](lifecycle.md) |
| 处理流式绘制、迟到消息和长会话 | [回复缓冲](live-buffer.md) · [历史分页与阅读位置](history-pages.md) · [旧 ACP 记录恢复](acp-recovery.md) |
| 显示协作状态和任务依据 | [伙伴状态](agent-presence.md) · [工作流计划](workflow.md) · [来源、步骤与依赖图](work-details.md) |
| 分派待办、接收审批和跟进 | [账户待办](account-inbox.md) · [跟进队列](followup-queue.md) · [操作回调](integration.md) |
| 为工具、模型和产物接入业务视图 | [交互工具卡](tool-cards.md) · [模型卡与版本对比](model-cards.md) · [扩展注册和选择](extensions.md) · [Bot 能力中心与激活](capability-center.md) |

## 接口与样例

UI 事件使用 `agent-ui.events/1`，Runtime 到 UI 的映射使用 `runtime-to-ui/1`，Kernel 的宿主协议为 `agent-kernel.host/1`。三者分别演进。[模块地图](modules.md)标出了转换、持久化、渲染和用户操作各自的责任。用[UI 事件 JSON Schema](contracts/ui-event.schema.json)、[Runtime JSON Schema](contracts/runtime-to-ui.schema.json)、[Surface JSON Schema](contracts/surface-event.schema.json)、[示例会话](examples/conversation.jsonl)、[后台任务样例](examples/background.jsonl)和[离线检查器](examples/check.py)可以独立开发适配器。

[项目首页](../README.md) · [Loom 与 Ark 宿主场景](host-scenarios.md) · [多产品事件回放](product-flows.md) · [Orca、AionUi 与 OpenMausBot 对照](external-apps.md)
