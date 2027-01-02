# Runtime 到 UI 的事件契约

UI Kit 的公共事件继续使用 `agent-ui.events/1`。Runtime 事实使用 `runtime-to-ui/1` 信封进入 Host 或 UI Kit Adapter。两者独立版本化，组件只读取公共 UI 事件和已经授权的 State、Surface 投影。

## Runtime 信封

`RuntimeEventEnvelope` 包含 `executionId`、`epoch`、`runtimeSequence` 对应的排序上下文、`sessionId`、`runId`、`createdAt`、`type` 和 `data`。当前 TypeScript 入口位于 `src/core/runtime-to-ui.ts`。

运行时可以声明 `harnessId` 和 `transportId`。模型、Provider 和 Harness 差异应当在 Adapter 中转换，不能要求组件识别供应商事件名称。

```ts
import { projectRuntimeEvent } from "@shiluyuan/agent-ui-kit/core";

const projection = projectRuntimeEvent(runtimeEvent);
// projection.kind is "ui-events", "state", "surface" or "resource"
```

## 映射原则

- `run.waiting` 映射为带等待状态的公共 `run.status`。
- `run.resumed` 映射为公共 `run.status: running`。
- `run.parent_linked` 映射为带 `parentRunId` 的公共 Run 元数据。
- `run.declaration` 映射为带 Harness、Provider、Model、能力和支持 Surface 的公共能力声明。
- `state.*` 进入独立的 Shared State Store。
- `surface.*` 进入独立的 Surface Runtime。
- 产物、资源、引用和文件事实进入资源投影层。
- 已经属于 `agent-ui.events/1` 的事件保持原事件类型，经过 Host 校验后再进入 reducer。

Runtime Adapter 不执行工具、不渲染组件，也不把原始 Harness payload 传给 React 或 Vue。
