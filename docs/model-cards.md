# 可选的模型卡片

宿主按应用、Bot 和界面选择卡片目录。第一种卡片对比同一产物的两个版本。根据当前用户可读的归档记录构造目录，模型只提交版本号和变化说明，产物身份、标题、卡片 ID 和修订号来自宿主。前端用 React 或 Vue 组件展示同一条 extension.published 事件。没有专用组件的客户端读取 fallback。

## 运行时

目录为每项定义生成模型说明和工具参数 Schema。可使用模型的函数调用，也可通过已有 Kernel 的宿主工具回调调用 project。此目录只描述展示能力，业务应用仍负责在运行前选择已授权的工具，以及在用户打开版本时再次检查权限。

流式渲染采用完整快照。宿主只在得到一组完整字段后发布一个新 revision。draft 可以先展示标题和已经生成的说明；ready 要求两个有效版本，允许用户打开预览。模型中断时可保留最后一个草稿。一次展示用同一 entityId，每次更新递增 revision，由宿主按已有事件协议持久化。消费端回放快照不执行动作。

```ts
import { artifactComparisonCard, createCardCatalog } from "@shiluyuan/agent-ui-kit/core";

const catalog = createCardCatalog(canCompare && archive.versions.length >= 2
  ? [artifactComparisonCard({
      artifactId: archive.id, title: archive.title, versions: archive.versions,
    })]
  : []);
// 工具描述、参数结构和模型说明来自同一份定义。
// 宿主另行提供已授权的两版正文或摘要，版本号本身不能说明内容有何不同。
const { tools, instructions } = catalog;

// 宿主投递一次完整快照，publish 使用自身会话日志分配 sequence。
const publishCard = (toolName, input, revision, phase) =>
  publish(catalog.project(toolName, input, {
    runId, entityId: comparisonId, revision, phase,
  }));
publishCard("compare_artifact_versions", { from: 1 }, 1, "draft");
// 模型工具回调中读取 name、input；示例第二次发布的 input 如下。
publishCard("compare_artifact_versions", {
  from: 1, to: 2, changes: ["第二版增加了按月份分组的表格。"],
}, 2, "ready");
```

同一目录可以注册不同名称的 ModelCardDefinition，名称冲突会报错。内置对比卡每次绑定一个产物和一组授权版本。切换产物时重建目录。允许普通文本回答的宿主可不注册任何卡片。目录仅接受注册名称，内置卡还会拒绝未授权版本、倒序版本、额外字段及过长说明。每次发布是完整快照，后续快照需包含之前仍想显示的内容。模型工具调用以完整参数为准；草稿来自宿主已经解析出的字段，断开的 JSON 片段先留在宿主缓冲区。

## 显示和打开预览

React 的 Conversation 可以这样接入：

```tsx
import { ArtifactComparisonCard, Conversation } from "@shiluyuan/agent-ui-kit/react";
import { readArtifactComparison } from "@shiluyuan/agent-ui-kit/core";

<Conversation state={state} renderEntry={entry =>
  entry.kind === "extension" && readArtifactComparison(entry)
    ? <ArtifactComparisonCard entry={entry} sessionId={state.sessionId}
        openArtifact={actions.openArtifact} versionLabel={v => "版本 " + v} />
    : undefined
} />
```

Vue 从 @shiluyuan/agent-ui-kit/vue 导入同名组件。侧栏绑定 compact 后可以折叠说明；两个框架都使用组件所在 AgentUI 的外观设置。

```vue
<ArtifactComparisonCard v-if="entry.kind === 'extension' && readArtifactComparison(entry)"
  :entry="entry" :session-id="sessionId" :open-artifact="actions.openArtifact"
  :version-label="v => '版本 ' + v" compact />
<p v-else-if="entry.kind === 'extension'">{{ entry.value.fallback }}</p>
```

openArtifact 接收 sessionId、artifactId 和 version。由宿主打开原生查看器，同时验证用户仍有权读取该版本。没有绑定回调时只显示版本号。模型无法通过卡片参数指定 URL、组件代码、宿主操作或目标产物。

## 复验

```sh
npm ci && npm test
CHROMIUM_PATH=/path/to/chromium node test/comparison-browser.mjs
```

使用 Loom 原生归档时额外设置 LOOM_REPO，并用 `node --import "$LOOM_REPO/node_modules/tsx/dist/loader.mjs" test/comparison-browser.mjs` 运行。使用真实模型时再设置 KERNEL_REPO、KERNEL_BIN、KERNEL_E2E_CONFIG 和 KERNEL_MODEL。测试从配置复制 Codex 后端，使用临时工作区和目录生成的工具定义。浏览器核对 React、窄屏 Vue、草稿刷新、完整快照恢复、两个版本的预览正文，以及没有专用渲染器时的文字回退。
