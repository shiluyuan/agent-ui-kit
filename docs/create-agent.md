# 创建独立 Agent 产品

`create-agent` 随 UI Kit 归档提供。可直接从 UI Kit 源码或已安装的包运行，生成项目与原仓库相互独立。以下命令使用 Linux x86_64、Node.js 24.9+、npm、tar 和 Bash。模板使用 React，已有 Vue 3 项目请使用[侧栏](agent-panel.md)或[三栏工作台](integration.md)的 Vue 接入示例。

| 模板 | 打开方式 | 会话行为 |
| --- | --- | --- |
| `chat`，默认 | [主对话](http://127.0.0.1:4180/) | 单会话，在进程内保存消息 |
| `sidebar` | [文档侧栏](http://127.0.0.1:4180/?mode=side) | 与主对话共用同一模板。选中文字后点「引用选区」，确认草稿后再发送 |
| `workspace` | [工作台](http://127.0.0.1:4180/) | Host SDK、多会话、独立草稿、历史和实时事件，SQLite 保存消息，可重启恢复 |

## 第一次创建

在 UI Kit 源码根目录运行。使用具有仓库读取权限的 GitHub CLI 下载已发布的 Linux worker。已有本地发行包及校验文件时，直接指定 `WORKER`。

```sh
set -e
npm ci
npm run build
ASSETS="$(mktemp -d)"
gh release download v0.6.4 --repo shiluyuan/agent-kernel --dir "$ASSETS"
(cd "$ASSETS" && sha256sum -c SHA256SUMS)
WORKER="$ASSETS/agent-kernel-0.6.4-linux-x86_64.tar.gz"
node cli/create-agent.mjs ../doc-assistant --template sidebar --kernel "$WORKER"
(
  cd ../doc-assistant
  npm install
  npm run check:agent
  npm start
)
```

打开[文档侧栏](http://127.0.0.1:4180/?mode=side)，选中一段文字、引用并发送。切换主对话后检查同一条消息只出现一次。使用 Ctrl+C 停止服务。目标父目录应存在，目标项目目录即使为空也不会被覆盖。端口被占用时用 `PORT=4181 npm start`。

如果已有当前候选版本的 UI Kit 安装目录，可以从已有应用执行 `./node_modules/.bin/create-agent ../another-app --template chat`。此时会在临时目录离线打包已安装的 Kit，跳过 npm 生命周期脚本。未传入 `--kernel` 时，在新项目运行检查和启动前将 `KERNEL_DIR` 指向[解压后的发行目录](starter.md#准备本地-worker)，必要时用 `KERNEL_BIN` 单独指定 worker。首次安装公共依赖需要 npm 源或完整缓存。

## 生成多会话工作台

继续在 UI Kit 源码根目录执行。假设同级目录 `../agent-kernel` 已签出与下表匹配的 Host SDK 和客户端源码。沿用上一步的 `WORKER`。若已有对应的三个 npm 归档，直接指定各自的文件路径。

```sh
set -e
PACKS="$(mktemp -d)"
npm pack --ignore-scripts --pack-destination "$PACKS" . ../agent-kernel/bindings/host ../agent-kernel/bindings/node
(cd "$PACKS" && sha256sum *.tgz > SHA256SUMS)
node cli/create-agent.mjs ../agent-workspace --template workspace \
  --kit "$PACKS/shiluyuan-agent-ui-kit-0.15.0-rc.1.tgz" \
  --host "$PACKS/shiluyuan-agent-host-0.1.0-rc.1.tgz" \
  --client "$PACKS/shiluyuan-agent-kernel-client-0.7.0-rc.1.tgz" \
  --kernel "$WORKER"
(
  cd ../agent-workspace
  npm install
  npm run check:agent
  npm start
)
```

打开[工作台](http://127.0.0.1:4180/)，新建两个会话，各发送一条不同的消息。切换会话并刷新，每条回复应只在原会话中显示一次。停止并重启服务，验证已发送的消息仍可查看。默认数据库位于项目的 `.agent-data/`，根据后端区分，保持该目录在版本库之外。

## 修改工作台

- 在 `examples/workspace/app.jsx` 中替换导航与业务内容。每个会话的草稿都单独保存在页面内，页面刷新后仅恢复已受理的消息。重试未确认的请求时保留原始 `clientRequestId`。
- 在 `examples/workspace/server.mjs` 中替换本机用户、工作区和模型选择。阅读 [Host SDK 接口](https://github.com/shiluyuan/agent-kernel/blob/main/docs/host-sdk.md)和[持久化说明](https://github.com/shiluyuan/agent-kernel/blob/main/docs/host-store.md)，需要多个服务实例时可注入 PostgreSQL 连接池。
- 关闭网页只会断开订阅。要停止某个任务，请点击对应会话的停止按钮。只有工作台模板具备这一行为。当前工作台将助手正文、审批与追问发送到界面。工具参数及私有推理不会自动公开。
- 运行 `npm run check:agent` 可核对归档摘要、安装文件和 worker 版本。使用外部配置时确认服务进程只持有所选引擎需要的权限。切换账号或工作区前，选择隔离的数据库路径 `HOST_DB`，避免跨环境恢复旧会话。

## 版本与升级

| 组件 | 已验证的组合 |
| --- | --- |
| UI Kit 与 CLI | `0.15.0-rc.1` |
| 工作台 Host SDK | `0.1.0-rc.1` |
| 工作台单独安装的 Node 客户端 | `0.7.0-rc.1` |
| Linux worker | `0.6.4` |
| 主对话和文档侧栏从 Kernel 目录加载的客户端 | `0.6.4` 或 `0.7.0-rc.1` |

- [版本清单](../cli/compatibility.json)规定可组合的版本。生成器检查包名、版本和模板文件，工作台还校验 Host SDK 对客户端的精确要求。
- 仅从可信来源取得代码与归档。Linux 包必须带有同目录的 `.sha256` 校验文件或 `SHA256SUMS` 对应记录，格式与 `sha256sum 文件名` 一致。提供 npm 归档的校验记录时也会核对。使用 `--kit` 可以保留指定归档的原始字节。
- 新项目的 `agent.json` 记录各归档 SHA-256。启动时核对归档摘要、已装包版本与实际 worker 版本。首次安装后，将 `vendor/`、`agent.json`、`package.json` 和 `package-lock.json` 一起保存到自己的私有项目。换机器后执行 `npm ci` 和 `npm run check:agent`。
- 升级前备份工作台数据库，在新目录生成应用、核对模板差异、验证旧会话和新请求。回退时恢复同一次备份的程序、锁文件、归档及数据。

## 接到真实服务

默认 `npm start` 和 `npm run dev` 忽略继承的模型配置，仅运行本地回显。使用已获授权的模型时，按[真实引擎配置](starter.md#3-换成真实模型)准备独立的 `KERNEL_DIR`、`KERNEL_CONFIG`、`KERNEL_BACKEND` 和 `KERNEL_MODEL`，再运行 `npm run start:configured`。此命令使用外部 Kernel 目录中为所选引擎准备的依赖，模型调用可能计费。凭据只注入服务端。

所有模板都只用于本机开发。工作台默认把访问者视为同一位本机用户。嵌入现有系统时，在服务端替换 `authenticate`，按已验证的用户和会话选择工作区、限制工具和可见事件，验证跨用户访问被拒绝。接入写操作前，应实现审批、结果核对与幂等处理。
