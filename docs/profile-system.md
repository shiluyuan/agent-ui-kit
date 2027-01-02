# Profile System

Profile 只描述产品形态、组件组合、事件可见性、展示策略、主题和交互入口。服务端能力仍由 Host 授权，Profile 不能绕过权限。

## 层级

```text
Product Profile → Agent Profile → Conversation Profile → User Preference
```

```ts
import { resolveAgentUIProfile, officialAgentUIProfiles } from "@shiluyuan/agent-ui-kit/core";

const profile = resolveAgentUIProfile(
  officialAgentUIProfiles.workspace,
  { capabilities: { allowQueue: true } },
  { ui: { density: "comfortable" } },
);
```

官方 Profile 包含 `chat`、`sidebar`、`floating`、`copilot`、`workspace`、`bot`、`fleet`、`coding`、`data-agent`、`document-agent`、`review` 和 `mobile-chat`。

## 展示策略

`resolvePresentationState` 统一处理流式、完成、失败、等待和用户手动操作。优先级固定为手动选择、用户偏好、Conversation、Agent、Product、事件默认规则。组件不应各自实现一套自动展开逻辑。

```ts
const state = resolvePresentationState(profile, {
  family: "tool",
  status: "error",
});
```

Profile 只决定是否显示和放置位置。事件事实仍由 Core State 决定，浏览器本地展示状态不能改变运行事实。
