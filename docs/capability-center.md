# 给每个 Bot 接入能力中心

在工作台、侧栏或群聊的成员设置中挂载 `CapabilityCenter`。用户可以按分类和状态筛选运行环境、模型、技能、工具与 MCP 服务，搜索名称、说明或问题，展开「查看详情」定位依赖。组件默认英文，传入 `capabilityZhCN` 使用中文。只展示时传入 `report` 和 `labels` 即可。

以下示例使用 UI Kit `0.24.0-rc.3`、Host SDK `0.5.0-rc.3` 和 Kernel Client `0.7.0-rc.4`。按[创建项目](create-agent.md)准备锁定的归档。只把 UI Kit 和所选框架装入前端，Host SDK 与 Client 留在 Node.js 24.9+ 服务端。

## 服务端生成报告并校验激活请求

把下例保存为服务端的 `capabilities.mjs`，运行 `node capabilities.mjs`。示例用内存数据切换当前会话的模型，不会发起模型调用。

```js
import { resolveCapabilities, requireCapabilities } from "@shiluyuan/agent-host";

const scope = { botId: "writer", conversationId: "weekly", mode: "chat" };
const runtime = { kind: "runtime", id: "local" };
let current = "fast";
function report() {
  return resolveCapabilities({
    scope,
    version: "policy-1",
    items: [
      { ...runtime, label: "本地服务" },
      ...["fast", "review"].map(id => ({
        kind: "model", id, label: id === "fast" ? "快速" : "审校",
        active: current === id, requires: [runtime],
      })),
    ],
  });
}

function activate(request) {
  const fresh = report();
  requireCapabilities(fresh, request);
  if (request.selected.length !== 1 || request.selected[0].kind !== "model")
    throw Error("请选择一个模型");
  current = request.selected[0].id;
  return report();
}

const shown = report();
const next = activate({
  scope: shown.scope, revision: shown.revision,
  selected: [{ kind: "model", id: "review" }],
});
console.log(next.items.find(item => item.active)?.label); // 审校
```

接入应用时用已登录用户的会话存储替代全局变量。查询接口返回 `report()`，激活接口接收下方 `Activation`，成功后返回刷新过的报告。两个接口都要先验证租户、账号、Bot、会话归属和操作权限，从服务端确定允许的模式、目录和策略。只返回用户可见的名称与解释，过滤凭据、命令、路径和原始诊断。可用 `extensionCapabilities(await client.listExtensions(query))` 转换授权目录，详见 [Host SDK 能力说明](https://github.com/shiluyuan/agent-kernel/blob/main/docs/capability-center.md)。

- `ready` 表示当前可用。依赖缺失、循环或未就绪会产生 `blocked`。停用和服务不可用分别显示为 `disabled`、`unavailable`。可将运行环境的 `issues` 设为 `[{ state: "disabled", code: "OFF", message: "请先启用运行环境" }]`，检查两个模型是否都受阻。
- `active` 只标识当前选择。服务端每次激活或执行前重新读取策略并校验 `scope`、`revision` 和所选的 `{ kind, id }`。用事务或版本条件保护写入。后台任务实际启动时再次复核。
- 版本冲突时刷新报告，请用户重新确认。遇到作用域不符时丢弃旧请求。管理停用、授权或连接操作需要独立权限，使用[扩展目录](extensions.md)管理注册项。

## React 与 Vue 共用动作

在前端新建 `capability-actions.ts`。宿主传入 `activate` 函数调用自己的激活接口。请求期间设置 `busy`，成功后用服务端返回的新报告替换旧值，失败时显示可操作的错误。需要确认的操作由宿主在提交前询问。

```ts
import type {
  CapabilityCenterProps, CapabilityRef, CapabilityReport, CapabilityScope,
} from "@shiluyuan/agent-ui-kit/core";

export type Activation = {
  scope: CapabilityScope;
  revision: string;
  selected: CapabilityRef[];
};
export type CenterInput = {
  report: CapabilityReport;
  busy?: boolean;
  activate: (request: Activation) => void;
};
export function controls({ report, busy, activate }: CenterInput): CapabilityCenterProps {
  return {
    report, busy,
    actions: item => item.kind === "model" && !item.active
      ? [{ id: "activate", label: "设为当前模型", disabled: item.state !== "ready" }]
      : [],
    onAction({ kind, id }, actionId, revision) {
      if (actionId === "activate")
        activate({ scope: report.scope, revision, selected: [{ kind, id }] });
    },
  };
}
```

### React

```tsx
import { AgentUI, CapabilityCenter, capabilityZhCN } from "@shiluyuan/agent-ui-kit/react";
import "@shiluyuan/agent-ui-kit/styles.css";
import { controls, type CenterInput } from "./capability-actions";

export function BotCapabilities(props: CenterInput) {
  return (
    <AgentUI density="compact" theme="auto">
      <CapabilityCenter {...controls(props)} labels={capabilityZhCN} />
    </AgentUI>
  );
}
```

### Vue 3

```vue
<script setup lang="ts">
import { AgentUI, CapabilityCenter, capabilityZhCN } from "@shiluyuan/agent-ui-kit/vue";
import "@shiluyuan/agent-ui-kit/styles.css";
import { controls, type CenterInput } from "./capability-actions";

const props = defineProps<CenterInput>();
</script>

<template>
  <AgentUI density="compact" theme="auto">
    <CapabilityCenter v-bind="controls(props)" :labels="capabilityZhCN" />
  </AgentUI>
</template>
```

已有 `AgentUI` 容器时直接挂载子组件。两端都调用 `actions(item)` 生成按钮，点击时触发 `onAction(item, actionId, revision)`。按钮在 `busy`、动作禁用或缺少回调时不可用。自有设计系统可以从 `/core` 导入 `capabilityCenterView` 和 `createCapabilityFilter` 复用筛选与动作逻辑。

## 多个 Bot 和后台任务

每份报告对应一个 `{ botId, conversationId, mode }`，其中 `mode` 为 `chat` 或 `task`。同一群聊中的不同 Bot 分别加载报告，禁止把一个成员的可用模型或工具授权复制给其他成员。并排渲染时可用 `/core` 的 `capabilityScopeKey(report)` 作组件键。切换账号时清空缓存并卸载旧视图。

同一作用域刷新会保留筛选和仍在列表中的展开项。切换 Bot、会话或模式时组件自动重置。宿主切换时先移除旧报告，取消旧请求或用请求序号忽略迟到的响应，避免把上一位成员的结果显示给当前成员。

## 在 UI Kit 源码目录验证

```sh
npm ci
npm run build
node --test test/capabilities.test.mjs
CHROMIUM_PATH=/usr/bin/chromium node test/capabilities-browser.mjs
```

浏览器路径按本机调整。两端都应能用 Enter 展开详情、用键盘触发授权动作，重置筛选后焦点回到搜索框。检查 320px 深色侧栏与宽屏浅色工作台无横向溢出。
