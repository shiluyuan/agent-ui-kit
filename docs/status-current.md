# 当前状态

本文记录 UI Kit 的当前架构边界。历史版本和旧验收记录仍保留在 `docs/releases` 与 `docs/acceptance.md`，接入项目应以本文和当前兼容清单为准。

## 定位

Agent UI Kit 是事件驱动的 Agent 前端基础库。它接收经过 Host 授权和投影的运行事实，维护可回放的 Core State，再把状态交给 React、Vue 3 或自有设计系统渲染。

当前实现已经覆盖对话、工具、审批、交互、计划、任务、产物、差异、终端、工作台、后台任务、子 Agent 和事件恢复。新的架构边界补齐了 Runtime-to-UI 契约、共享状态、独立 Surface Runtime 和 Profile Resolver。

## P0 自身能力状态

当前 P0 以 UI Kit 自身能力为验收对象，已经形成可用闭环。

- Core Reducer、Timeline Selector、Conversation State、Shared State 和 Profile Resolver 已经统一导出。
- Runtime `runtime-to-ui/1` 信封会先校验，再把公共 UI 事件、Shared State、Surface 和 Resource 分到独立通道。`materializeRuntimeUiEvents` 可以把已授权的公共投影直接还原为 Reducer 可回放的 `agent-ui.events/1` 事件。
- Kernel 原生 `runtime-event/1` 现在有有状态 `createKernelFactMiddleware`，会在 Host 边界校验 `eventVersion/scope/runtimeSequence`，拒绝跨执行、乱序和冲突重放，记录 host-only/drop 指标，再产出连续的 `agent-ui.events/1` 事件。`docs/examples/kernel-facts.jsonl` 和默认 Demo 的 Kernel Bridge Tab 展示了这条链路。
- React 和 Vue 都有可直接使用的 Conversation 容器。Vue 端同时导出 PendingList、RunTree、ActivityStream，并继续保留 headless `useTimeline` 和独立卡片。
- React 和 Vue 都有 catalog-scoped `SurfaceRenderer`。它只渲染 Basic Surface 节点，按钮和字段变更只通过回调交给 Host，不执行模型生成的代码。
- React、Vue 和无框架 Core 仍然共享同一套事件类型、回放语义和展示策略。能力授权和工具执行仍由 Host 负责。

P0 仍有两项需要后续联合 fixture 才能完成的验收。其一是 Kernel、AG-UI 和多产品事件的全量等价回放。其二是移动端和真实浏览器环境的视觉矩阵。它们不影响当前 Core、Reducer、Timeline 和 React/Vue 基础闭环的使用。

## 四层边界

1. Runtime Adapter 校验运行时信封，并把 Kernel、AG-UI 或产品事实投影为公共事实。
2. Core State 只处理可回放的 UI 事件、共享状态和选择器，不依赖框架、DOM 或网络。
3. Surface Runtime 独立维护动态 UI 的组件树、数据、revision 和 action 记录，不把 Surface 混入 Conversation Entry。
4. Profile Resolver 把产品、Agent、Conversation 和用户偏好合并成渲染配置。能力授权仍由 Host 决定，Profile 只决定展示和交互入口。

## 新入口

- `@shiluyuan/agent-ui-kit/core` 导出 `runtime-to-ui`、`shared-state` 和 `profile-system`。
- `@shiluyuan/agent-ui-kit/surfaces` 导出无框架 Surface Runtime 与基础 Catalog。
- `@shiluyuan/agent-ui-kit/adapters/runtime/*` 提供 Runtime Adapter 的稳定分层路径。
- `@shiluyuan/agent-ui-kit/adapters/surfaces/*` 提供 A2UI、OpenUI 和 Surface Registry 的分层路径。

旧的 `@shiluyuan/agent-ui-kit/adapters/*.js` 路径继续保留，便于已有项目逐步迁移。

## 当前限制

- A2UI 仍以受控 Basic Catalog 和表单适配为主。
- Kernel 联合 fixture 当前覆盖一条完整的 middleware → HTTP page → SSE → `watchConversation` 回放链路，尚未宣称 33 类 native runtime event 的逐类等价回放或真实生产 outbox 负载验收。
- OpenUI 入口提供安全的换行 JSON Surface 流解析和 Runtime 接线，完整 OpenUI Lang 语法与跨平台组件库仍需后续协议 fixture 冻结后接入。
- Product Adapter 仍保留旧文件位置，新目录提供兼容导出，后续可以在不改 Core 的前提下逐步迁移实现。
