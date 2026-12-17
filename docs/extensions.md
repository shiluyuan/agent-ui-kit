# 扩展目录与启停

要在同一视图检查模型、运行环境和扩展依赖，先接入 [Bot 能力中心](capability-center.md)。下文介绍注册、管理与单轮选择。

React 和 Vue 的 ExtensionList 接受同一份宿主返回的扩展目录。宿主先从登录身份解析策略、工作区和 Bot，查询 Kernel 的 extensions.list，再将摘要传给组件。管理开关修改已注册扩展的启用状态，本轮选择框只修改这次提交的 ID。可以只绑定一种操作。

宿主提交管理请求时携带目录 revision，成功后刷新。版本冲突也要重新加载并由用户确认。默认停用影响新运行。若宿主在管理界面提供“同时停止正在使用的任务”选项，可在确认后发送 stopActive: true，并依靠运行事件更新任务状态。目录只含公开元数据，命令、路径、环境变量和授权头留在服务端。

```tsx
import {ExtensionList} from "@shiluyuan/agent-ui-kit/react";

<ExtensionList catalog={catalog} selected={selectedIds} busy={saving}
  onSetEnabled={(id, enabled, revision) => saveChange(revision, {op:"setEnabled", id, enabled})}
  onSelect={(id, selected) => selectForNextRun(id, selected)}
  onRegister={(kind) => openRegistrationForm(kind)}
  onEdit={(item, revision) => openEditor(item.id, revision)}
  onRemove={(id, revision) => requestRemoval(id, revision)}
  formatReason={item => translateReason(item.reason)}
  labels={{enabled:"启用",selected:"本轮选用",addMcp:"注册 MCP 服务"}} />
```

Vue 3 从 @shiluyuan/agent-ui-kit/vue 导入 ExtensionList，使用相同的 props 与回调。在模板中可用 @set-enabled、@select、@register、@edit 和 @remove。用 enabled 展示管理状态，用 available 判断本轮能否选用。提交前过滤已停用的选择，并把当前 revision 作为 extensionRevision 送给 Kernel。注册和编辑表单由宿主提供，以复用应用自己的权限、凭据管理和文件选择器。[Kernel 管理契约](https://github.com/shiluyuan/agent-kernel/blob/main/docs/extensions.md)

## 一次运行的选择

查询支持提示词模板的 Kernel 时传 `includePrompts: true`。在 ExtensionList 上绑定 `onRegisterPrompt` 可以打开宿主的模板注册表单。目录中的 `parameters` 是本轮需填写的名称，宿主可以据此渲染输入框。向 Kernel 发送选择之前，用 core 的 `inspectExtensionSelection(catalog, selected, { promptValues, fixedTools })` 检查本轮组合。返回的 `issues` 可用于提示缺少哪个参数、哪个技能依赖哪项工具，及该工具由哪个扩展提供。仅当 `request` 存在时允许提交。fixedTools 是宿主本次已经绑定的固定工具名称。宿主始终从已认证的工作区重新校验实际绑定与目录版本。

```ts
const { issues, request } = inspectExtensionSelection(catalog, selectedIds, {
  promptValues: { review_format: { language: "中文" } },
  fixedTools: boundTools.map(tool => tool.name),
});
if (request) await submitRun({ input: draft, ...request });
else showSelectionIssues(issues);
```

选用带参数的模板时，可以把 `promptValues` 和 `onPromptChange(id, parameter, value)` 传给 React 或 Vue 的 ExtensionList，让它直接显示受控输入框。移除模板后从本轮提交的 promptValues 移除相应项；草稿可以继续留在宿主。后端使用扩展能力需配套 Kernel 0.5.0。

## Bot 默认值与本轮覆盖（Kernel 0.6.0）

宿主按 Bot 的策略和工作区调用 `listExtensions({...query, botRef, includePrompts:true})`。将返回的目录传入 React 或 Vue 的 ExtensionList。绑定 `onSetBotDefaults(ids, revision)` 后即显示独立的“Bot 默认使用”开关。回调将有序列表提交为 `{op:"setBotDefaults", botRef, extensions:ids}`，成功后刷新目录；并发冲突时重新读取。已删除的默认项也可在组件中移除。

对话框以 `undefined` 表示继承，显式数组表示本轮覆盖，空数组表示清空。用 `inspectBotExtensionSelection(catalog, override, options)` 同时取得用于渲染的 selected、校验 issues 和提交用的 request。继承模式提交的请求省略 extensions，保留 extensionRevision。运行请求由服务端补上已授权的 botRef。若用户点“恢复 Bot 默认值”，将 override 设回 undefined。带参数的模板每轮单独填写。启动前刷新当前 Bot 和后端对应的目录。

```ts
const preview = inspectBotExtensionSelection(catalog, override, { promptValues, fixedTools });
if (preview.request) await submitForBot(botId, { input, ...preview.request });
else showSelectionIssues(preview.issues);
```

验收使用两个独立 Bot 和同一工作区。React 与 Vue 各自在浏览器保存默认工具与带参数模板，随后省略 extensions 启动运行，完成工具回调，并验证停用后再次启动会失败。使用 gpt-5.6-luna 的模型验收另外覆盖了 DSH 继承 Skill 和 stdio MCP、Codex 继承原生 Skill 和宿主工具，两条路径均实际调用一次工具并返回技能与工具各自生成的随机标识。
