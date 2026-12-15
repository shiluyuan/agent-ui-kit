# 工具结果卡

宿主用工具名称选择展示方式。注册表精确匹配 `entry.name`，只读取成功完成的 `tool.completed` 的 `output` 对象。未注册、状态异常、类型错误或超过限制时，内置组件显示最多 4096 个字符的纯文本预览。预览会限制深度、字段数量和字符串长度。工具参数、错误和进度仍由外层工具卡展示。

## 配置与接入

```ts
import { createToolCardRegistry, type ToolResourceRequest } from "@shiluyuan/agent-ui-kit/core";

const registry = createToolCardRegistry({
  sales: "table",
  counts: "chart",
  report: "file",
  preview: "web",
  receipt: "custom",
});
const labels = {
  previous: "上一页", next: "下一页", empty: "暂无记录",
  file: "文件", web: "网页", openFailed: "无法打开资源，请重试。",
};
async function openResource(request: ToolResourceRequest) {
  const resource = await host.authorizeAndResolve(request);
  if (!resource) throw new Error("Access denied");
  await host.openViewer(resource);
}
```

React 的 `Conversation` 可传入 `toolCards`。已提供的 `renderToolOutput` 优先。单独使用时可从 `@shiluyuan/agent-ui-kit/react` 导入 `ToolOutputCard`，再传入 `entry` 和 `sessionId`。

```tsx
<Conversation state={state} toolCards={{
  registry, labels, openResource,
  renderCustom: entry => <Receipt data={validateReceipt(entry.output)} />,
}} />
```

Vue 3 从 `@shiluyuan/agent-ui-kit/vue` 导入 `ToolCallCard` 和 `ToolOutputCard`，在 `output` 插槽中渲染。自定义卡可使用 `custom` 插槽或 `renderCustom` 回调，插槽优先。

```vue
<ToolCallCard :entry="tool">
  <template #output="{ entry }">
    <ToolOutputCard :entry="entry" :session-id="state.sessionId"
      :registry="registry" :labels="labels" :open-resource="openResource">
      <template #custom="{ entry: result }">
        <Receipt :data="validateReceipt(result.output)" />
      </template>
    </ToolOutputCard>
  </template>
</ToolCallCard>
```

## 输出约定

| 注册类型 | output 示例 | 展示与限制 |
| --- | --- | --- |
| table | `{"title":"库存","columns":["地区","数量"],"rows":[["上海",8]]}` | 1 到 16 个不重名列，最多 500 行。每行长度与列数一致，允许有限数字、布尔值、null 和最多 512 个字符的字符串。每页 10 行，列头可切换升降序，空值排在最后。 |
| chart | `{"points":[{"label":"净增","value":-4}]}` | 1 到 48 个有限数值。条长按最大绝对值归一化，同时显示原始带符号值。 |
| file | `{"resourceId":"report-7","version":2,"title":"备货单"}` | 仅展示标题，绑定资源处理器后提供打开按钮。 |
| web | `{"resourceId":"page_4","title":"本周看板"}` | 同文件卡。资源由宿主解析和展示。 |
| custom | 宿主自定义 | 宿主验证输出结构和长度，并选择可信组件。回调缺失或同步抛错时回退到文本。 |

表格和图表的标题可选，文件和网页必须提供标题。标题、列名和图表标签最多 160 个字符且不可全为空白。资源 ID 最多 256 个字符，允许 ASCII 字母、数字、下划线、短横线和非首位的点号。可选版本号为正安全整数。

## 信任边界

内置组件不执行脚本，不加载远程内容，也不从输出生成链接。资源按钮仅在用户点击后调用 `openResource`，等待期间禁用重复点击，失败时显示可本地化提示并允许重试。请求只包含 `sessionId`、`runId`、`callId`、`tool`、`kind`、`resourceId` 和可选的 `version`。宿主必须根据已登录用户、会话和工具调用重新检查资源权限，确保引用和版本确实属于该调用。禁止将资源 ID 直接拼接成路径或 URL。

仅将可公开给当前用户的字段交给 UI，包括可能进入回退预览的字段。自定义组件收到完整工具条目，应自行限制内容、隔离渲染异常并避免将输出传给 HTML、脚本或网络地址。宿主变更注册配置后需创建新的注册表。
