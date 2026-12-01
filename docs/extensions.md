# 扩展目录与启停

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
