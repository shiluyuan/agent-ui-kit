# Surface Runtime

Surface 是由事件驱动的动态 UI 状态。它与 Conversation State 分开维护，可以被消息引用，但不会直接修改消息、工具或 Run。

## Surface 状态

每个 Surface 维护以下字段：

- `surfaceId`、`sessionId`、`runId`
- `catalogId`
- `revision`
- `status`
- 受 Catalog 约束的 `tree`
- JSON 数据模型 `data`
- 最近一次 action 记录

```ts
import { basicSurfaceCatalog, createSurfaceRuntime } from "@shiluyuan/agent-ui-kit/surfaces";

const surface = createSurfaceRuntime({ catalog: basicSurfaceCatalog });
surface.apply(openedEvent);
surface.apply(patchEvent);
const snapshot = surface.snapshot();
const restored = createSurfaceRuntime({ catalog: basicSurfaceCatalog });
restored.restore(snapshot, snapshot.revision);
```

Runtime 只记录 action 请求和提交结果，不执行模型生成的 JavaScript、HTML、脚本或网络请求。Host 必须重新鉴权 action。

## 安全边界

- 组件必须存在于注册 Catalog。
- Props、节点深度、节点数量、数据大小和 Patch 数量有上限。
- Patch 必须声明 `baseRevision`，冲突时拒绝覆盖当前状态。
- `__proto__`、`prototype` 和 `constructor` 指针被拒绝。
- 未注册组件、非法 Props 和非法 Patch 进入错误状态或由 Host 降级处理。
- 重连时使用快照和 revision 恢复，不能依赖浏览器临时 DOM。
- `restore(snapshot, sequence)` 会重新校验 Catalog、树、数据和作用域，恢复后的下一帧必须使用更大的 sequence。
- `reset()` 只清除当前 Surface 的状态和去重窗口，保留订阅者，适合宿主确认 Surface 已删除后重新创建。
- A2UI 的组件批次先在临时树上校验，失败时不会污染已提交的组件和 revision。

`@shiluyuan/agent-ui-kit/adapters/surfaces/a2ui` 继续提供现有 A2UI Basic 表单适配。`@shiluyuan/agent-ui-kit/adapters/surfaces/openui` 提供安全的换行 JSON Surface 流解析入口，后续可在 Catalog 不变的前提下增加 OpenUI Lang 解析器。

`createA2UiSurfaceRuntime` 可以把 Basic Catalog 的 `createSurface`、`updateComponents`、`updateDataModel` 和 `deleteSurface` 操作转换为同一套 Surface Runtime 事件。动作只进入 Host 可审计的 action 记录。
