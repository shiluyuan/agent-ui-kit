# 当前验收入口

## 基线

```sh
npm ci
npm run build
npm test
```

当前基线覆盖 Core Reducer、Runtime Adapter、产品适配器、React/Vue SSR、恢复、工作台、数据卡片和视觉辅助测试。

## 新增架构入口

- `runtime-to-ui/1` 信封校验和公共 Run 映射
- Shared State 的 snapshot、delta、reset 和 conflict
- Surface Catalog、树校验、revision、Patch 和 action 记录
- Product → Agent → Conversation → User Profile 合并
- React 和 Vue `AgentUI` 的 `profile` 参数
- React 和 Vue 的 `Conversation`、`PendingList`、`RunTree` 与 `ActivityStream`
- React 和 Vue 的 catalog-scoped `SurfaceRenderer`
- `materializeRuntimeUiEvents` 到 Reducer 的公共事件闭环
- Kernel `runtime-event/1` → `createKernelFactMiddleware` → HTTP page / SSE → `watchConversation` → React Conversation 的完整离线链路

## P0 判断

UI Kit 自身的 Core、Reducer、Timeline、Conversation、Profile、Shared State、Surface Runtime 和 React/Vue 基础绑定已通过当前本地回放与 SSR 验证。外部 OpenUI Lang Parser 和外部组件库不属于当前 P0 阻塞项。OpenUI 当前仍是安全 JSON Surface 流接线，保持在后续适配范围。

## 验收边界

A2UI Basic Catalog 和 OpenUI Surface 接线可以独立回放。完整 OpenUI Lang、多 Runtime 等价 fixture、Fleet 大规模性能和移动端视觉矩阵仍需要配套 Kernel 与产品 fixture 后再列为通过。当前 Chrome 已完成浏览器行为回归，视觉捕获完成 84 个画面和布局断言。像素报告通过 30/84 个基准画面，其余差异在未修改的 `v0.25.0-rc.3` 基线复现，属于现有截图基准漂移，仍需单独审阅，不能把它标记为本次 P0 已完全通过。
