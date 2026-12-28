# Agent Demo 助手工作台

Agent Demo 用 Agent UI Kit 把聊天、工具调用和交互周报放在同一个页面。六个助手共用一个模型，各自保留对话和草稿。选择小蓝可以分析一份模拟投放表，查看渠道趋势，导出 CSV 明细和 Markdown 周报。

## 离线回放

使用 Node.js 24、npm 和 Bash。在 **agent-ui-kit 源码仓库根目录**执行以下命令。首次安装依赖需要访问 npm，无需 Rust、模型或 API 密钥。

```bash
npm ci
npm run demo:agent
```

用浏览器直接打开生成的 `demo/agent-demo/build/Agent-Demo-Workspace.html`。它是可单独复制的 HTML 文件，回放期间没有网络请求。

1. 初始页面展示第一轮回答。点击“分析完成”查看工具、用时和公开摘要。点周报卡片打开简报，选择渠道查看走势，切换到“源数据”筛选明细。下载按钮按当前标签导出整份周报或完整 CSV。
2. 点输入区的播放键，回放新增 2 万元预算的追问。顶栏回转箭头可以重播第一轮。回放仅含这两轮，切换助手和自由提问需要启动实时对话。
3. 左下角“外观设置”可调整深浅色、字号、行距和折叠行为，也可导出设置。两份预设位于 [presets](./presets)，可用 `importAgentDesign` 读取。

## 启动实时对话

当前源码组合为 UI Kit 0.25.0-rc.3、Kernel 和 Client 0.8.0-rc.5、Host 0.6.0-rc.5。稳定版组合见 [v0.24.0 说明](../../docs/releases/v0.24.0.md)。以下步骤适用于 Linux x86_64、Node.js 24.9+、npm、Bash 和 Rust 1.88+。npm 包附带演示源码，以下安装脚本使用两个项目的源码仓库。

将 [agent-kernel](https://github.com/shiluyuan/agent-kernel) 和 [agent-ui-kit](https://github.com/shiluyuan/agent-ui-kit) 放在同一个父目录。首次从源码构建时运行 `rustup target add wasm32-unknown-unknown`。即使设置了 `KERNEL_BIN`，脚本也会在打包前为源码中的两个 SDK 构建 Wasm 策略模块。从 UI Kit 仓库根目录执行以下命令。

```bash
bash demo/agent-demo/setup.sh
cd demo/agent-demo
```

脚本会构建 Worker 和 UI Kit，使用本地 Kernel 源码打包 Node Client 和 Host，分别在 `backend/node_modules` 和 `icons/node_modules` 安装服务端绑定与图标。它不会修改项目的依赖清单或锁文件。Kernel 在其他目录时，先导出绝对路径 `KERNEL_DIR`。如已有可执行的 Worker，可导出绝对路径 `KERNEL_BIN` 跳过 Rust 构建。请在启动服务的终端保留这些变量。

以下两种方式任选一种，从 `demo/agent-demo` 执行。浏览器打开终端显示的地址，默认为 `http://127.0.0.1:4196`。可用 `PORT` 更改端口。

### 本地 Qwen3 4B

自行准备 Qwen3 4B Q4_K_M 的 GGUF 权重。下列命令将推理依赖安装到当前演示目录，使用 CPU 运行。模型文件与原生运行库不随源码分发。

```bash
npm install --prefix . --no-save --package-lock=false --ignore-scripts --omit=optional \
  node-llama-cpp@3.22.4 @node-llama-cpp/linux-x64@3.22.4
export AGENT_DEMO_LOCAL_MODEL=/absolute/path/to/Qwen3-4B-Q4_K_M.gguf
node server.mjs
```

指定 `AGENT_DEMO_LOCAL_MODEL` 后只使用本地模型。可先点“生成渠道投放周报”，发送并打开周报卡片，再点“追加 2 万元预算怎么分？”发送追问。Enter 发送，Shift+Enter 换行。

### OpenCode Go

仅在希望使用云端模型时执行。发送问题会将问题、必要的会话上下文和工具返回的模拟数据发给 OpenCode，可能消耗账户额度。以下 Bash 命令隐藏密钥输入，按 Ctrl+C 停止服务后退出子 shell。

```bash
(
  unset AGENT_DEMO_LOCAL_MODEL
  read -rsp "OpenCode Go API key " OPENCODE_API_KEY
  printf '\n'
  export OPENCODE_API_KEY
  node server.mjs
)
```

## 数据与运行方式

- `metrics.mjs` 提供 2026 年 12 月 14 日至 20 日的 28 条模拟记录，分属 4 个渠道。合计花费 100,400 元、成交额 309,301 元、订单 1,713 笔。整体 ROI 为成交额除以花费，约为 3.08，不能用于推算利润。预算分配仅作演示。
- 两个只读工具负责读取和汇总数据。图表按固定算法绘制。本地模式按问题选择工具，向模型提供已核算的指标，涉及前两名的预算分配时还会给出可选的拆分金额。模型撰写简报和建议。云端模式由模型选择工具。
- `recording.json` 保存本地 Qwen3 4B 的两轮回答、公开工具事件和回放时间点。界面显示的耗时按前端轮询估算，回放压缩了等待时间。
- 浏览器通过 `createConversationWorkspace` 和 `createWorkspaceHttpClient` 连接 Node Host，Rust Worker 执行请求。`AgentUI` 和 `Message` 渲染聊天消息。示例只监听本机，使用固定身份和临时 SQLite 数据库。刷新可恢复对话，正常退出服务会清除数据库。草稿仅留在当前页面，外观偏好存于浏览器本地。请勿将本机演示直接用作多用户服务。

## 修改与验证

| 修改目标 | 文件 |
| --- | --- |
| 默认配色、字号、折叠策略、角色提示 | `config.js` |
| 主对话、流式消息、工具过程与输入框 | `app.jsx`、`session.js` |
| 联系人、外观配置、动效 | `Product.jsx`、`Mascot.jsx`、`mascot.css` |
| 交互图表、原始数据、导出 | `Report.jsx`、`metrics.mjs` |
| 主题和响应式布局 | `styles.css` |
| 服务器、Worker、模型连接 | `server.mjs`、`backend` 目录 |

修改演示前端后，从 `demo/agent-demo` 执行 `node build.mjs` 重建实时页面，或执行 `node build.mjs --replay` 重新生成离线文件。

从仓库根目录运行浏览器测试。使用已安装的 Chromium，检查五种宽度、图表、数据筛选、导出、主题设置、回放取消和断网使用。测试不会调用模型。

```bash
CHROMIUM_PATH=/absolute/path/to/chromium npm run test:agent
```
