# 创建独立 Agent 产品

[组件、配置继承与 --design 生成项目](studio.md) · [AG-UI 一致性与重连](ag-ui-recovery.md)

[按产品和伙伴设置排版](typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

[单 Agent 持久化接入](single-agent.md) · 给主对话、侧栏、浮窗和编辑助手增加 `--durable` 并提供 `--host`、`--client` 两个归档，即可启用会话恢复、记忆和分支。以下单会话说明默认使用轻量模式。

`create-agent` 随 UI Kit 归档提供。选择 `--template` 决定产品形态，选择 `--framework react` 或 `--framework vue` 决定界面框架。六种模板都支持这两种框架，默认生成 React 主对话。新项目只安装所选框架，生成后可移出原仓库独立开发。

| 模板 | 适合的产品 | 首次体验 |
| --- | --- | --- |
| `chat` | 独立主对话 | 发消息后切换到侧栏，继续同一段会话 |
| `sidebar` | 文档侧栏 | 选中文字，点「引用选区」，确认草稿后再发送 |
| `floating` | 嵌入现有页面的浮窗 | 点「打开助手」对话，收起后再次展开，检查消息仍在 |
| `copilot` | 文档改写助手 | 选中文字，点「改写选区」，输入要求并发送。在预览中编辑、应用或放弃修改 |
| `workspace` | 多会话工作台 | 分别编辑草稿，发送消息后重启服务，检查历史是否恢复 |
| `multi-agent` | 多助手协作 | 给不同成员分派任务，分别查看进度与回复 |

前四种默认使用 `examples/starter/`，一次执行一个任务。刷新可恢复消息，服务重启后内存会话清空。文档只在当前页面中编辑，刷新前请另存。前四种加 `--durable` 后也可以通过 Host SDK 保存会话。后两种使用 `examples/workspace/`，依赖 Host SDK 和单独安装的 Node 客户端，使用 SQLite 持久化已受理的消息。

创建后可按需接入 [Bot 能力中心](capability-center.md)，让用户检查每个成员在当前会话或任务中可用的模型、工具与依赖。

## 第一次创建

以下示例先生成 Vue 3 文档侧栏，再生成 React 工作台。所有模板都支持两种框架。将 `--framework vue` 与 `--framework react` 互换，并给新项目换一个目录名，就能试另一套实现。

使用 Linux x86_64、Node.js 24.9+、npm、tar、Bash 和可下载 Release 附件的 GitHub CLI。选下面一种方式准备生成器。首次安装公共依赖需要可用的 npm 源或完整缓存。

**方式 A · 使用 GitHub 附件**。在空目录下载 [UI Kit v0.24.0](https://github.com/shiluyuan/agent-ui-kit/releases/tag/v0.24.0) 的安装包和校验清单。全程使用同一个 Bash 终端。

```sh
set -e
ASSETS="$PWD/vendor"
mkdir -p "$ASSETS/ui"
gh release download v0.24.0 --repo shiluyuan/agent-ui-kit --dir "$ASSETS/ui"
(cd "$ASSETS/ui" && sha256sum -c SHA256SUMS)
KIT="$ASSETS/ui/shiluyuan-agent-ui-kit-0.24.0.tgz"
npm init -y
npm install "$KIT"
CLI="$PWD/node_modules/.bin/create-agent"
```

**方式 B · 使用源码**。在 UI Kit 源码根目录执行。`npm pack` 的 `prepack` 会构建 CLI 所需的 `dist/`。如要运行文末测试，请选这条路径。

```sh
set -e
ASSETS="$(mktemp -d)"
mkdir -p "$ASSETS/ui"
npm ci
npm pack --pack-destination "$ASSETS/ui"
(cd "$ASSETS/ui" && sha256sum *.tgz > SHA256SUMS)
KIT="$ASSETS/ui/shiluyuan-agent-ui-kit-$(node -p 'require("./package.json").version').tgz"
test -s "$KIT"
CLI="$PWD/cli/create-agent.mjs"
```

**两种方式都继续执行以下命令**。从 [Kernel v0.7.0](https://github.com/shiluyuan/agent-kernel/releases/tag/v0.7.0) 下载 Linux x86_64 worker、Host SDK、Node 客户端和 `SHA256SUMS`。保持原始文件名，确认三个归档的校验结果均为 `OK`。轻量侧栏使用 worker 随附的客户端，另外两个 tgz 留给持久化模板。

```sh
mkdir -p "$ASSETS/kernel"
gh release download v0.7.0 --repo shiluyuan/agent-kernel --dir "$ASSETS/kernel"
(cd "$ASSETS/kernel" && sha256sum -c SHA256SUMS)
WORKER="$ASSETS/kernel/agent-kernel-0.7.0-linux-x86_64.tar.gz"
node "$CLI" ../doc-assistant --template sidebar --framework vue --kit "$KIT" --kernel "$WORKER"
(
  cd ../doc-assistant
  npm install
  npm run check:agent
  npm start
)
```

打开[文档侧栏](http://127.0.0.1:4180/?mode=side)，选中一段文字、引用并发送。切换主对话后检查同一条消息只出现一次。使用 Ctrl+C 停止服务。目标父目录应存在，目标项目目录即使为空也不会被覆盖。端口被占用时用 `PORT=4181 npm start`。

要做浮窗或改写助手，换用新的目录名与对应模板。后续仍在各自目录执行 `npm install`、`npm run check:agent` 和 `npm start`。默认使用本地回显，测试改写时手动编辑预览后再点「应用修改」。检查原文、替换范围及「撤销修改」是否符合预期。

```sh
node "$CLI" ../floating-helper --template floating --framework react --kit "$KIT" --kernel "$WORKER"
node "$CLI" ../editor-helper --template copilot --framework vue --kit "$KIT" --kernel "$WORKER"
```

如果应用已安装 UI Kit 0.24.0，可以在应用目录执行 `./node_modules/.bin/create-agent ../another-app --template chat`。此时会在临时目录离线打包已安装的 Kit，跳过 npm 生命周期脚本。未传入 `--kernel` 时，在新项目运行检查和启动前将 `KERNEL_DIR` 指向[解压后的发行目录](starter.md#准备本地-worker)，必要时用 `KERNEL_BIN` 单独指定 worker。首次安装公共依赖需要 npm 源或完整缓存。

## 从源码联调 Kernel 候选版

使用 `0.25.0-rc.2` 源码生成器和相邻的 `../agent-kernel` 源码，在 Linux x86_64 上构建。请先安装 Rust 稳定版、Cargo、Node.js 24.9+、npm、tar 和 sha256sum。用 `rustup target add wasm32-unknown-unknown` 安装策略模块的编译目标。Worker、Client、Host 必须来自同一个 Kernel 提交。记录两个仓库的提交及制品 SHA-256。

```bash
set -eu
RC="$(mktemp -d)"
git rev-parse HEAD
git -C ../agent-kernel rev-parse HEAD
npm ci
npm run build
npm pack --ignore-scripts --pack-destination "$RC"
(
  cd ../agent-kernel
  sh scripts/package-linux.sh "$RC"
  npm pack --ignore-scripts --pack-destination "$RC" ./bindings/node ./bindings/host
)
(cd "$RC" && sha256sum -c *.tar.gz.sha256 && sha256sum *.tgz *.tar.gz > SHA256SUMS)
node cli/create-agent.mjs ../candidate-chat --template chat --framework react --durable --kernel-rc \
  --kit "$RC/shiluyuan-agent-ui-kit-0.25.0-rc.2.tgz" \
  --kernel "$RC/agent-kernel-0.8.0-rc.4-linux-x86_64.tar.gz" \
  --host "$RC/shiluyuan-agent-host-0.6.0-rc.4.tgz" \
  --client "$RC/shiluyuan-agent-kernel-client-0.8.0-rc.4.tgz"
cd ../candidate-chat
npm install
npm run check:agent
npm start
```

生成器默认使用 Worker 和 Client 0.7.0、Host 0.5.0。显式传入 `--kernel-rc` 后使用[候选版清单](../cli/compatibility-rc.json)。稳定版与候选版不能混装。若改用外部 `KERNEL_DIR`，运行前仍会核对版本。模板默认使用本地回显，进程复用需在应用服务端单独配置。已有存储升级或回退前请排空旧实例、备份数据，并阅读[迁移说明](https://github.com/shiluyuan/agent-kernel/blob/main/docs/host-store.md)。

候选 Client 分别携带 kernel、provider、workflow、task 四个 Wasm 模块，Host 携带 kernel 和 memory 两个模块。上面的 `package-linux.sh` 会在打包 SDK 前构建它们。若只从 Kernel 源码打包 SDK，请先运行 `node scripts/build-policy.mjs`。生成器检查归档是否包含清单指定的模块，`npm run check:agent` 会校验安装内容并验证 Wasm 格式。已安装的 SDK 按需加载模块。

## 生成多会话工作台或多助手产品

按 Ctrl+C 停止侧栏，继续使用同一终端中的 `ASSETS`、`CLI`、`KIT` 和 `WORKER`。下面两组命令任选其一准备 Host 和 Client。它们必须按[版本表](../cli/compatibility.json)配套安装。

**使用 GitHub 附件**。复用上一步已校验的 Kernel v0.7.0 归档。

```sh
PACKS="$ASSETS/kernel"
```

**从源码打包**。假设相邻的 `../agent-kernel` 已签出表中配套的 Host 与 Client。

```sh
PACKS="$ASSETS/sdk"
mkdir -p "$PACKS"
npm pack --ignore-scripts --pack-destination "$PACKS" ../agent-kernel/bindings/host ../agent-kernel/bindings/node
(cd "$PACKS" && sha256sum *.tgz > SHA256SUMS)
```

**生成 React 工作台**。下方 `--kernel` 指向 v0.7.0 的 Rust worker 归档。

```sh
HOST="$PACKS/shiluyuan-agent-host-0.5.0.tgz"
CLIENT="$PACKS/shiluyuan-agent-kernel-client-0.7.0.tgz"
node "$CLI" ../agent-workspace --template workspace --framework react \
  --kit "$KIT" --host "$HOST" --client "$CLIENT" \
  --kernel "$WORKER"
(
  cd ../agent-workspace
  npm install
  npm run check:agent
  npm start
)
```

打开[工作台](http://127.0.0.1:4180/)，新建两个会话，各发送一条不同的消息。切换会话并刷新，每条回复应只在原会话中显示一次。停止并重启服务，验证已发送的消息仍可查看。

要并行咨询多位助手，保留上一步的归档变量，在原目录创建另一个项目。

```sh
node "$CLI" ../agent-team --template multi-agent --framework vue \
  --kit "$KIT" --host "$HOST" --client "$CLIENT" --kernel "$WORKER"
(
  cd ../agent-team
  npm install
  npm run check:agent
  PORT=4181 npm start
)
```

打开[并行讨论](http://127.0.0.1:4181/)，给「策划」「工程」「评审」同时发送问题，再只选「评审」追问。每个成员只应看到发给自己的消息。默认回显会返回相同的原文。接入真实模型后，服务端针对每个角色设置提示词，选中几位成员就会分别发起几次请求，费用也会分别计算。

每次讨论都为三位成员创建独立会话。切换讨论保留当前页面草稿，刷新后只恢复服务端已接收的消息。某位成员未确认送达时，先核对该列记录，再点该成员的「重试」。按钮复用原请求编号。关闭提示后重新发送会生成新请求。

模板演示并行提问和独立回答，不自动转交其他成员的上下文。三名成员默认共用后端与 `project` 工作区。会话隔离无法阻止工具访问同一文件。接入真实项目时按身份和成员分配工作区与权限，设置并发、用量和写入限制。

工作台和并行讨论都要求同时提供 `--host` 和 `--client`，它们已启用存储，不能再加 `--durable`。前四种模板只有在启用 `--durable` 时才接受这两个参数。默认数据库位于项目的 `.agent-data/`，按模板和后端区分，保持该目录在版本库之外。

### 让侧栏在服务重启后保留消息

沿用上述四个归档，启动独立的 React 侧栏。发送一条消息后停止服务，再到 `../saved-sidebar` 执行 `npm start`。检查已完成的消息仍可查看。文档正文和未发送草稿需要另外保存，详见[持久化说明](single-agent.md)。

```sh
node "$CLI" ../saved-sidebar --template sidebar --framework react --durable \
  --kit "$KIT" --host "$HOST" --client "$CLIENT" --kernel "$WORKER"
(
  cd ../saved-sidebar
  npm install
  npm run check:agent
  npm start
)
```

## 修改生成的项目

| 目标 | React 入口 | Vue 3 入口 | 主要修改点 |
| --- | --- | --- | --- |
| 主对话、侧栏、浮窗、改写 | `examples/starter/app.jsx` | `examples/starter/vue-app.js` | 文档交互在同目录的 `workspace.jsx` 或 `vue-editor.js`，改写流程共用 `copilot.js` |
| 多会话工作台 | `examples/workspace/app.jsx` | `examples/workspace/vue-app.js` | 替换导航、业务内容和草稿策略 |
| 并行讨论 | `examples/workspace/team-react.jsx` | `examples/workspace/team-vue.js` | `team.js` 管理成员与会话，`team-view.js` 管理界面，`server.mjs` 定义成员角色与模型权限 |

新项目的 `agent.json` 记录模板和框架。启动器据此配置服务端，忽略外部的 `AGENT_TEMPLATE` 与 `AGENT_FRAMEWORK`。生成时只复制对应的入口，切换框架请在新目录生成，迁移自己的业务代码。已有应用也可以直接使用[侧栏](agent-panel.md)或[工作台](integration.md)组件。

### 接入 Host SDK

- 每个会话的草稿都单独保存在页面内，页面刷新后仅恢复已受理的消息。重试未确认的请求时保留原始 `clientRequestId`。
- 在 `examples/workspace/server.mjs` 中替换本机用户、工作区和模型选择。阅读 [Host SDK 接口](https://github.com/shiluyuan/agent-kernel/blob/main/docs/host-sdk.md)和[持久化说明](https://github.com/shiluyuan/agent-kernel/blob/main/docs/host-store.md)，需要多个服务实例时可注入 PostgreSQL 连接池。
- 工作台和并行讨论关闭网页后只会断开订阅。要停止任务，请点击对应会话或成员的停止按钮。服务端将助手正文、审批与追问发送到界面。工具参数及私有推理不会自动公开。
- 运行 `npm run check:agent` 可核对归档摘要、安装文件和 worker 版本。使用外部配置时确认服务进程只持有所选引擎需要的权限。切换账号或工作区前，选择隔离的数据库路径 `HOST_DB`，避免跨环境恢复旧会话。

## 查看一次调试记录

停止普通服务后，在生成的项目目录执行 `npm run dev:inspect`，打开页面，发送测试消息，再点击右侧「调试」。可按会话过滤，检查首字时间、总耗时和重复事件，或导出脱敏 JSON。暂停显示不会停止任务。使用合成数据，勿向页面事件总线发送正文或凭据。详见[事件调试面板](devtools.md)。

该命令仅在本次本地回显进程启用 `AGENT_INSPECT=1`。普通启动和真实模型启动都会清理继承的调试开关。停止调试服务后执行 `npm start` 即可恢复。

## 版本与升级

下表适用于默认生成方式。使用 `--kernel-rc` 时请按[候选版组合](#从源码联调-kernel-候选版)准备依赖。

| 组件 | 版本 |
| --- | --- |
| UI Kit 与 CLI | `0.24.0` 正式版，或 `0.25.0-rc.2` 源码候选版 |
| 持久化单 Agent、工作台及并行讨论的 Host SDK | `0.5.0` |
| 持久化单 Agent、工作台及并行讨论单独安装的 Node 客户端 | `0.7.0` |
| Linux worker | `0.7.0` |
| 前四种模板在轻量模式下从 Kernel 目录加载的客户端 | `0.7.0` |

- [版本清单](../cli/compatibility.json)规定可组合的版本。生成器检查包名、版本和模板文件，工作台和并行讨论还校验 Host SDK 对客户端的精确要求。
- 仅从可信来源取得代码与归档。Linux 包必须带有同目录的 `.sha256` 校验文件或 `SHA256SUMS` 对应记录，格式与 `sha256sum 文件名` 一致。提供 npm 归档的校验记录时也会核对。使用 `--kit` 可以保留指定归档的原始字节。
- 新项目的 `agent.json` 记录各归档 SHA-256。启动时核对归档摘要、已装包版本与实际 worker 版本。首次安装后，将 `vendor/`、`agent.json`、`package.json` 和 `package-lock.json` 一起保存到自己的私有项目。换机器后执行 `npm ci` 和 `npm run check:agent`。
- 升级前备份工作台数据库，在新目录生成应用、核对模板差异、验证旧会话和新请求。回退时恢复同一次备份的程序、锁文件、归档及数据。

## 接到真实服务

默认 `npm start` 和 `npm run dev` 忽略继承的模型配置，仅运行本地回显。使用已获授权的模型时，按[真实引擎配置](starter.md#3-换成真实模型)准备独立的 `KERNEL_DIR`、`KERNEL_CONFIG`、`KERNEL_BACKEND` 和 `KERNEL_MODEL`，再运行 `npm run start:configured`。此命令使用外部 Kernel 目录中为所选引擎准备的依赖，模型调用可能计费。凭据只注入服务端。多 Agent 模板的 `default` 策略需明确允许 `system-prompt`、`stream` 和 `native-resume`。缺少角色提示权限时 Kernel 会拒绝执行。

所有模板都只用于本机开发。工作台和并行讨论默认把访问者视为同一位本机用户。嵌入现有系统时，在服务端替换 `authenticate`，按已验证的用户和会话选择工作区、限制工具和可见事件，验证跨用户访问被拒绝。接入写操作前，应实现审批、结果核对与幂等处理。

## 验证全部模板

在 UI Kit 源码根目录沿用前面的四个归档变量，并设置 `CHROMIUM_PATH` 指向可用的 Chromium。测试在临时空目录逐个生成项目，安装依赖，验证框架隔离、归档与 worker 版本，通过浏览器检查普通启动和调试启动的本地回显。首次运行需联网安装公共依赖，缓存完整时可设置 `npm_config_offline=true`。

```sh
node --test test/create-agent.test.mjs
node test/template-matrix.mjs "$KIT" "$CLIENT" "$HOST" "$WORKER"
```
