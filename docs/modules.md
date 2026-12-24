# 模块地图与扩展方式

如果只是在应用中使用组件，从下面的公开入口导入。维护 UI Kit 源码时，再按目录定位实现。安装包的入口由 `package.json` 中的 `exports` 决定，避免在应用中直接导入 `src/` 或 `dist/` 的内部文件。

## 选入口

表中路径均接在 `@shiluyuan/agent-ui-kit` 后面。例如状态层使用 `import { replayEvents } from "@shiluyuan/agent-ui-kit/core"`。

| 入口 | 功能 | 何时使用 |
| --- | --- | --- |
| `/core` | 校验、重放、历史窗口、订阅、视图选择器、`workActivitiesForRun` 和操作类型 | 自有设计系统、Node 服务或框架无关测试 |
| `/react` 或默认入口 | `AgentUI`、`AgentShell`、`AgentPanel`、[`CapabilityCenter`](capability-center.md)、`Conversation`、`Composer`、`ActivityStream`、`useConversation`、`WorkDetails` | 使用 React 18.3 或 19，同时安装同版本 React DOM |
| `/vue` | `AgentUI`、`AgentShell`、`AgentPanel`、[`CapabilityCenter`](capability-center.md)、`useConversation`、`useTimeline`、`Message`、`WorkDetails` 和事件卡 | 使用 Vue 3.3+，在模板中决定如何排列消息和工具 |
| `/vue/markdown` | 可选的 `Markdown` 组件 | 在 Vue 的消息插槽中显示 Markdown |
| `/styles.css` | 完整组件样式，已含任务详情和受控问答 | 在应用入口或布局中引入一次 |
| `/work-details.css` | 仅任务来源、步骤和依赖图的样式 | 页面只嵌入 `WorkDetails` 时使用 |
| `/decisions.css` | 仅受控问答、分工和逐项审阅样式 | 只嵌入[交互组件](decisions.md)的页面 |
| `/adapters/a2ui` | `createFormSurface` | 处理受支持的 A2UI 表单子集 |
| `/adapters/kernel` | `projectKernelEvent` 将一次执行的事件映射为零条或多条草稿 | 在 Node 客户端 `commitEvent` 回调中转换已授权事实 |
| `/adapters/workflow` | `projectWorkflowSnapshot` 把已提交的工作流快照映射到活动事件 | 展示跨执行的计划和进展 |
| `/adapters/ag-ui` | `createAgUiAdapter` | 接收兼容的 AG-UI 事件 |
| `/schema` | JSON Schema | 在应用与宿主之间核对事件格式 |

另有 `/adapters/ark`、`/adapters/loom`、`/adapters/tower`、`/adapters/mri`、`/adapters/blender`、`/adapters/ekko`、`/adapters/orca` 和 `/adapters/openmausbot`。查看[适配器覆盖范围](adapters.md)确定哪些事件能直接使用。

## 按目录定位实现

| 源码目录 | 主要文件 | 适合放什么 |
| --- | --- | --- |
| `src/adapters/` | `kernel.ts`、`workflow.ts`、`ag-ui.ts`、`draft.ts` | 将各运行时的事件映射成统一草稿。不要把运行时判断分散到组件 |
| `src/core/` | `validation.ts`、`reducer.ts`、`entry-reducer.ts`、`checkpoint.ts` | 公共状态、重复事件处理、重放和恢复 |
| `src/core/` | `draft-sync.ts`、`draft-protocol.ts`、`draft-view.ts` | [跨设备草稿同步、断网恢复和冲突决策](draft-sync.md) |
| `src/core/` | `source.ts`、`http-source.ts`、`history-pages.ts`、`live-buffer.ts` | 订阅、重连、分页和流式绘制 |
| `src/core/` | `presentation.ts`、`work-details.ts`、`work-graph.ts` | 两个框架共享的筛选、步骤分组和依赖图数据 |
| `src/dom/` | `reading-position.ts`、`agent-panel.ts`、`markdown.ts` | 框架共用的阅读位置、界面行为和 Markdown 处理 |
| `src/react/`、`src/vue/` | 各自的 `index.ts`、`message`、`work-details`、`work-graph` | 组件、交互和框架生命周期 |
| `src/*.css` | `styles.css`、`work-details.css` 等 | 组件样式。使用已有主题变量，避免覆盖应用全局选择器 |
| `docs/contracts/`、`docs/examples/` | `ui-event.schema.json`、`conversation.jsonl` | 协议和可重放样例。修改协议后运行 `npm run build` 重新生成校验器与类型 |
| `examples/`、`test/` | `starter/`、`sqlite-host.mjs`、`replay.mjs`、`packed-pair.mjs` | 从可运行示例进入，最终在干净应用中验证归档 |

## 以任务依赖图为例

1. 服务端读取最新任务快照，只保留当前用户有权查看的来源、步骤、公开摘要和证据。步骤 ID 保持稳定，每个步骤显式声明 `dependsOn`，起点用空数组。
2. 在 React 或 Vue 引入 `WorkDetails`，传入 `steps` 和 `showDependencies`。共享层负责步骤分组和依赖关系，两个框架各自负责渲染与键盘交互。输入不完整或依赖成环时保留列表视图。
3. 重试按钮通过 `onRetryStep` 传出步骤 ID。宿主检查当前用户、任务和修订，去重并执行，再返回新快照。仅在浏览器更新状态无法完成重试。
4. 在源码根目录先执行 `npm run build` 和 `node --test test/work-details.test.mjs`。交互检查可执行 `CHROMIUM_PATH=/usr/bin/chromium node test/browser.mjs`。示例和图规模限制见[任务详情](work-details.md)。

## 只扩展应用时

- 改外观，优先调整[预设、插槽](appearance.md)和[主题参数](theming.md)。
- 改工具结果，按照[工具卡片](tool-cards.md)在宿主注册专用渲染器，保留没有专用组件时的文本展示。
- 接入新引擎，在服务端转换经过授权的事件，分配持久的会话序号并提供[历史、快照与 SSE](first-run.md#换成业务系统的实时会话)。同一份事件可以同时驱动两个框架。
- 为 UI Kit 增加公共模块，先核对 `src/*/index.ts` 和 `package.json` 的导出，再从新安装的包中检查类型和运行时导入。参考[开发与验证](contributing.md)。
