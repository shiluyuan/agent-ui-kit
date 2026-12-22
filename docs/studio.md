# 从界面配置到可运行项目

适用于 UI Kit 0.24.0、Host SDK 0.5.0、Node 客户端 0.7.0 和 worker 0.7.0。使用 Node 24.9+。按[生成器说明](create-agent.md#第一次创建)准备本地归档。

## 第一个应用

1. 在 UI Kit 根目录运行 `npm ci` 和 `npm run demo:designer`。选择中文数据工作台、普通助手、侧边栏或代码助手。
2. 在事件页勾选要展示的事件。用「回放」检查准备、公开摘要、工具耗时与自动折叠。切到「组件」勾选需要的视图，用上下箭头排序。导出 agent-design.json。配置不包含对话、文件、SQL 凭据和权限。
3. 在同一个仓库根目录生成应用。下面的命令通过 [`KERNEL_DIR`](starter.md#准备本地-worker) 使用已解压的本地 worker。需要嵌入 worker 或生成持久化工作台时，按[项目生成指南](create-agent.md)补充归档参数。

```sh
npm run build
node cli/create-agent.mjs ../data-assistant --framework react --template sidebar --design "$HOME/Downloads/agent-design.json"
cd ../data-assistant
npm install
npm run check:agent
npm start
```

框架可换成 vue。生成时先校验配置，写入新项目的 examples/agent-design.json。主界面绑定排版、色彩、事件展示和过程行为。用户在 Aa 设置的阅读偏好可覆盖排版默认值。组件清单决定下方数据视图的顺序和开关，应用需提供已授权的数据及回调。没有数据的组件不会生成空卡片。切换预设前建议导出当前值。老版 v1 JSON 不含 components 时兼容全部组件，传空数组则全部关闭。

## 业务数据

```js
import "@shiluyuan/agent-ui-kit/styles.css";
import { mountDataWorkspace, createAgentDesign } from "@shiluyuan/agent-ui-kit/core";

export function show(target, host) {
  const design = createAgentDesign("workbench", {
    components: ["filters", "chart", "table", "references", "sql", "files", "review"]
  });
  return mountDataWorkspace(target, {
    design, chart: "mixed", filters: [0],
    data: {columns: ["月份", "受理", "办结"], rows: [["一月", 64, 51], ["二月", 72, 69]]},
    definitions: [{name: "受理", definition: "按首次受理日期统计，工单去重"}],
    references: [{title:"服务手册", location:"第 4 页", excerpt:"首次受理日期以登记时间为准。",
      open: () => host.openSource(4)}],
    sql: host.initialSql,
    query: (sql, signal) => host.readOnlyQuery(sql, signal),
    files: host.authorizedFiles, pdf: host.pdfLoader,
    changes: host.changes, comments: host.notes,
    comment: (note, signal) => host.addNote(note, signal)
  });
}
```

卸载时调用返回的清理函数。React 和 Vue 3 从各自入口导入 DataWorkspace，分别使用 `<DataWorkspace options={options} />` 和 `<DataWorkspace :options="options" />`。保持 options 引用稳定，切换数据版本时替换整个对象。编辑中重挂载会清空临时筛选、SQL 草稿与尚未提交的评论。

| 组件 | 输入与交互 | 接入边界 |
| --- | --- | --- |
| 图表 | 首列分类，后续为数值。mixed、bar、line、pie 可切换。柱线共用纵轴 | 最多 60 行和 6 个指标，饼图取首个数值列。先聚合再展示 |
| 表格 | 固定表头、首列、虚拟滚动、搜索、排序、导出筛选后的 CSV | 固定 32px 行高，长值悬停查看。浏览器持有全部行，超大数据请先在服务端分页 |
| 筛选与依据 | filters 是分类列的零基下标，影响图表和表格。来源可展开摘录和执行宿主定位回调 | 最多 500 种分类值。原文权限按点击时的当前用户重新核验 |
| SQL 查询台 | 共享代码高亮与行号。Ctrl 或 Command 加 Enter 运行，编辑、取消或卸载会中止请求并忽略旧结果 | query 返回矩形数据集。宿主限制只读、权限、行数、超时并处理服务端取消。示例只识别 SELECT * FROM demo 和 LIMIT |
| 文件 | name、kind 和 Blob 类型的 content。支持 text、image、pdf、docx、xlsx | 图片只接受 PNG、JPEG、WebP、GIF。文件上限 32 MiB，Office 压缩包上限 16 MiB，读取的 XML 总量上限 8 MiB |
| 代码审阅 | changes 传入 path、before、after。按文件切换，查看增删片段、基础关键字着色和行评论 | 行评论包含 path、side、line、body。服务端按修订号保存。最多展示 2,000 行变更，不会写入源代码 |

Word 预览提取正文，最多 20 万字。Excel 读取首个编号工作表的前 1,000 行、64 列，仅展示缓存值，不运行公式和宏。无 Office 排版还原。PDF 可传 `pdfjsLib.getDocument` 进行画布分页，应用须配置同版本的本地 worker。已验证 pdfjs-dist 6.5.438 的 legacy/build/pdf.mjs 与 legacy/build/pdf.worker.mjs。未传加载器时提供浏览器沙箱预览和下载，部分浏览器禁用内嵌 PDF。

查询台与回答中的「核心 SQL」分开。正式回答仍使用 `selectCoreSql` 和 `ExecutionEvidence`，只展示关联本轮成功工具回执、用于结论的查询。讲解语法用普通代码块。

## 配置继承与冲突处理

```js
import { createDesignClient, resolveDesignLayers, resolveAgentDesign,
  DesignRevisionConflict } from "@shiluyuan/agent-ui-kit/core";

const api = createDesignClient("/preferences");
const names = ["product", "agent", "session", "user"];
const rows = await Promise.all(names.map(name => api.load(name)));
const layers = Object.fromEntries(names.map((name, i) => [name, rows[i].value]));
const policy = {values: {metrics: {tableSize: 13}}, locks: ["metrics.tableSize"]};
const {design, sources, ignored} = resolveDesignLayers("workbench", layers, policy);
const config = resolveAgentDesign(design);
console.log(sources["metrics.fontSizeBody"], ignored);
```

依次覆盖产品、Agent、会话、个人。metrics、colors、behavior 按字段合并，events 和 components 整组替换。组织值先应用，locks 指定的路径拒绝下层覆盖。策略由服务端下发。每次读写由服务端验证所有权与策略，详见 [Host 持久化示例](https://github.com/shiluyuan/agent-kernel/blob/main/docs/preference-store.md)。

`api.save("user", rows[3].revision, nextUserLayer)` 保存整层。捕获 DesignRevisionConflict 后重读远端，保留本地草稿供比较。用 `api.rollback("user", currentRevision, targetRevision)` 恢复历史。用 `api.watch("user", onRow, onError, 5000)` 轮询，用返回函数停止。切换身份或作用域必须清空缓存。服务端事件流应完整归并，展示选择仅作用于界面。

## 验收

- `npm test` 运行协议、配置、渲染、生成器和断线恢复测试。
- `node test/workspace-components.mjs` 检查组件、SQL 取消、行评论、两万行滚动和配置回读。PDFJS_BUILD 可指向本地 legacy/build。DOCX 和 XLSX 可指定含 test-document 文本及首行 A1 为 test-sheet、C1 为 42 的样例。
- `AGENT_DESIGN=/absolute/agent-design.json node test/template-matrix.mjs "$KIT" "$CLIENT" "$HOST" "$WORKER"` 对所有模板检查配置、安装、校验和、回显与诊断开关。浏览器测试可设置 CHROMIUM_PATH。
- `LOOM_REPO=/src/loom MRI_REPO=/src/mri-data-agent KERNEL_REPO=/src/agent-kernel node test/product-projections.mjs` 仅使用可信源码检出。测试提取 Loom 的 Tasks.emit 并替换 SQL 层，加载 MRI 的原生 AG-UI 导出器，回放 Ark 事件契约，连接 Host 配置处理器。独立于各业务应用的完整部署验收。
- 协议一致性与重连见 [AG-UI 1.0](ag-ui-recovery.md)。
