# Agent UI Kit · 开发文档

Agent UI Kit 给应用开发者一套可组合的 Agent 交互。后端提供标准事件与操作回调，前端按项目选用消息、工具、问答、权限审批、计划、任务、子 Agent、产物等组件。更换运行引擎时，界面继续消费同一套事件；更换产品风格时，宿主切换主题参数和展示配置。

[用户扩展的注册、启停与按次选择](extensions.md)

首次接入请从[安装并渲染第一个会话](first-run.md)开始。已实现的包入口、安装、构建、主题与测试命令见[仓库首页](../README.md)。JSON Schema 与合成事件样例可用于独立开发适配器、实现重放、对照服务端和前端。协议标识为 `agent-ui.events/1`，与宿主到 Rust Kernel 的 `agent-kernel.host/1` 分别演进。

| 想解决的问题 | 阅读入口 |
| --- | --- |
| 如何同时展示多位伙伴的状态？ | [多 Agent 状态与 React、Vue 组件](agent-presence.md) |
| 如何合并流式绘制并隔离迟到片段？ | [回复缓冲与终态处理](live-buffer.md) |
| 如何核对任务来源、展开工具证据、重试失败步骤？ | [任务来源与执行步骤](work-details.md) |
| 如何显示表格、图表与授权资源？ | [交互式工具卡](tool-cards.md) |
| 如何在 React 和 Vue 显示多任务进度？ | [工作流计划卡](workflow.md) |
| 新应用如何用最少的配置接入？ | [接入、组件与操作回调](integration.md) |
| 每种事件是什么、在哪些页面显示？ | [事件目录与能力选择](events.md) |
| 如何保证实时显示和历史重放一致？ | [协议、归约与重连](protocol.md) |
| 如何选择简洁、详细、产物或待办视图？ | [React 与 Vue 共用的预设和选择器](presentation.md) |
| 如何选择搜索首页、气泡对话或三栏工作台？ | [React 和 Vue 共用的外观配置与插槽](appearance.md) |
| 能否用系统原有的字体、字号、颜色、密度？ | [主题与展示 API](theming.md) |
| Kernel、AG-UI 以及其他来源怎样映射？ | [来源适配与边界](adapters.md) |
| 新宿主如何复测和上线？ | [贡献与发布验证](contributing.md) |
| 什么时候算可交付？ | [实施与验收](acceptance.md) |

**从一个工具调用开始。** [示例会话](examples/conversation.jsonl)包含一次请求、权限卡、工具结果和最终正文；[后台任务样例](examples/background.jsonl)展示前台对话结束后任务继续更新。两者均符合[事件 JSON Schema](contracts/ui-event.schema.json)。[离线检查器](examples/check.py)可以在编写组件之前运行。

应用已有自己的设计系统时，可仅使用无 DOM 的状态层和选择器，也可采用默认 React 组件并替换局部渲染。传输、业务鉴权、数据库和模型 SDK 由宿主管理；事件目录与组件清单不要求应用安装或开启所有功能。

[Loom 与 Ark 的接入场景](host-scenarios.md)

[Orca、AionUi 与 OpenMausBot 的能力对照](external-apps.md)

[模型卡片、Loom 版本对比和两端接入示例](model-cards.md)
