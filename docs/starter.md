# 从空目录启动第一个 Agent 网页

[按产品和伙伴设置排版](typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

[单 Agent 持久化接入](single-agent.md) · 给主对话、侧栏、浮窗和编辑助手增加 `--durable` 并提供 `--host`、`--client` 两个归档，即可启用会话恢复、记忆和分支。以下单会话说明默认使用轻量模式。

**[用 React 或 Vue 3 创建独立项目](create-agent.md)**。选择主对话、侧栏、浮窗、Copilot 改写、多会话工作台或多 Agent 并行讨论。生成器随 UI Kit 提供，无需安装 Ark。用 `npm run dev:inspect` 打开[本地事件调试器](devtools.md)。

先在本机完成一次消息收发，再接入模型。这个示例有一个 React 网页、一个 Node 宿主和一个真实的 Agent Kernel worker。首次启动使用本地回显，无需账号密钥、Rust 工具链或模型费用。

## 1. 选一个起点

| 来源 | UI Kit | 浏览器入口 | Kernel |
| --- | --- | --- | --- |
| 正式版归档或匹配源码 | 0.24.0 | 主对话和文档侧栏，可在同一页切换 | 0.7.0 Linux worker，使用 `KERNEL_DIR/bindings/node` 下的客户端 |
| GitHub Release | 0.13.2 | 原版单页对话 | 0.6.4 Linux 包，随包客户端 0.6.4 |

这里的 worker 是 Rust 可执行文件。starter 从 `KERNEL_DIR` 动态导入 Node 客户端，随 Linux 发行包运行时不需要再安装客户端 tgz。若指向 Kernel 源码，读到的是该提交的 `bindings/node`。使用 `--durable`、工作台或并行讨论时，请按[生成器说明](create-agent.md)另备 Host SDK `0.5.0` 和 Client `0.7.0`。还原 Ark 产品应在 Ark 仓库运行 `npm ci`，其锁文件、部署的 worker 与 starter 的解压目录分别管理。

### 准备本地 worker

准备 Linux x86_64、Node.js 24.9+、npm 和已登录的 GitHub CLI。在空目录打开 Bash，执行下面的命令。若已有 worker 解压目录，直接把 `KERNEL_DIR` 设为绝对路径，跳过下载和解压。配置了自定义模型时请在独立终端验证回显。路线 A 使用 [Kernel v0.7.0](https://github.com/shiluyuan/agent-kernel/releases/tag/v0.7.0)。如需路线 B 的原版单页示例，请先将下方 `KERNEL_VERSION` 改为 `0.6.4`。

```sh
set -e
KERNEL_VERSION=0.7.0
ARCHIVE="agent-kernel-${KERNEL_VERSION}-linux-x86_64"
mkdir -p kernel
gh release download "v$KERNEL_VERSION" --repo shiluyuan/agent-kernel --dir kernel
(cd kernel && sha256sum -c SHA256SUMS)
tar -xzf "kernel/$ARCHIVE.tar.gz" -C kernel
export KERNEL_DIR="$PWD/kernel/$ARCHIVE"
unset KERNEL_BACKEND KERNEL_CONFIG KERNEL_MODEL KERNEL_BIN
node "$KERNEL_DIR/examples/quickstart.mjs"
```

确认终端输出 `Hello from Agent Kernel`、`succeeded` 和 `confirmed`。下面两条路线任选其一，沿用当前 Bash 终端。

### 路线 A · 主对话和文档侧栏

已有仓库时进入 UI Kit 源码根目录，从 `npm ci` 开始执行。已在[首次接入](first-run.md#用安装包启动本地应用)创建 React 应用时，可直接使用其中的安装包启动命令。

```sh
git clone --branch v0.24.0 https://github.com/shiluyuan/agent-ui-kit.git
cd agent-ui-kit
npm ci
npm run starter
```

打开下列任一页面。请使用 `127.0.0.1`，示例服务会校验 Host 和 Origin。点击「发送」前确认引擎处于本地回显模式。

| 操作 | 预期结果 |
| --- | --- |
| 在[主对话](http://127.0.0.1:4180/)发送两条消息并刷新 | 页面恢复同一进程内的两轮记录 |
| 在[文档侧栏](http://127.0.0.1:4180/?mode=side)选择左侧文字，再点「引用选区」 | 文字加入待发草稿，确认发送前不会提交 |
| 拖动侧栏分隔条，试用收起、展开和切换主对话 | 对话、输入和未发送的草稿保留。刷新页面会清除未发送的草稿 |

手机上收起对话后可访问文档。选区引用会追加到已有草稿，合计超过 4000 字符时提示缩短。文档编辑只保留到刷新前。用「收起对话」和「展开对话」切换可见性，用「切换到主对话」和「移至侧栏」切换布局。

按 Ctrl+C 退出。修改示例前端后重新启动即可重新构建。若使用自编译内核，`KERNEL_DIR` 可指向已执行 `cargo build --release --locked` 的 Kernel 源码目录。指定其他 worker 路径时单独设置 `KERNEL_BIN`，并保留客户端及回显脚本所在的 `KERNEL_DIR`。例如以下命令复用已校验的发行版 worker，并加载相邻 Kernel 源码里的客户端。请在 UI Kit 源码目录运行。

```sh
KERNEL_BIN="$KERNEL_DIR/bin/agent-kernel" KERNEL_DIR="$(realpath ../agent-kernel)" npm run starter
```

这条命令的前提是当前终端的 `KERNEL_DIR` 仍指向 Linux 发行包解压目录。参见 [Kernel 产品接入](https://github.com/shiluyuan/agent-kernel/blob/main/docs/product-quickstart.md)。

### 路线 B · 使用原版单页示例

在准备了 Kernel 0.6.4 的目录执行。已有发行包和校验文件时放进 `ui/` 并跳过下载。两套 `SHA256SUMS` 放在不同目录中，避免覆盖。

```sh
mkdir -p ui
gh release download v0.13.2 --repo shiluyuan/agent-ui-kit --dir ui
(cd ui && sha256sum -c SHA256SUMS)
npm init -y
npm install ./ui/shiluyuan-agent-ui-kit-0.13.2.tgz react@19 react-dom@19
npm install --save-dev esbuild@0.25.12
npm pkg set 'scripts.start=node node_modules/@shiluyuan/agent-ui-kit/examples/starter/server.mjs'
npm start
```

打开 [本地页面](http://127.0.0.1:4180/)，点击「试试 Markdown」后按 Enter。应看到发送的内容和一条回显。再发一条消息并刷新，检查两轮内容都保留。「新会话」会清空本机示例的记录。

按 Ctrl+C 退出。重新打开终端时在此应用目录执行 `KERNEL_DIR="$PWD/kernel/agent-kernel-0.6.4-linux-x86_64" npm start`。两条路线都可以用 `PORT=4181` 指定其他端口。

## 2. 改成自己的产品

先停止服务器。以下以 0.24.0 为例。源码路线请先按[本地打包和 React 安装](first-run.md)创建单独应用，保留上面的 `KERNEL_DIR` 环境变量。以下命令在**安装了 UI Kit 的独立 React 应用根目录**执行。先检查 `examples/` 和 `scripts.start` 是否已有业务代码，已有项目请另选目标位置和命令名。完整复制目录并保留 SQLite 适配器的相对位置。

```sh
npm install --save-dev esbuild@0.25.12
mkdir -p examples
cp -R node_modules/@shiluyuan/agent-ui-kit/examples/starter examples/
KIT_EXAMPLES=node_modules/@shiluyuan/agent-ui-kit/examples
cp "$KIT_EXAMPLES/sqlite-host.mjs" "$KIT_EXAMPLES/studio.mjs" "$KIT_EXAMPLES/observe.js" examples/
cp "$KIT_EXAMPLES/design.js" "$KIT_EXAMPLES/agent-design.json" examples/
cp -R "$KIT_EXAMPLES/devtools" examples/
npm pkg set 'scripts.start=node examples/starter/server.mjs'
npm start
```

| 要改的功能 | 入口 | 责任 |
| --- | --- | --- |
| 文档、选区和布局切换 | 当前源码的 `starter/workspace.jsx` | 将 `DocumentEditor` 替换为自己的编辑器，使用 `Workspace` 保持同一会话 |
| 品牌、推荐问题、输入交互 | `starter/app.jsx`、`starter/style.css` | 使用 AgentUI 和 Conversation，按事件顺序调用 applyEvents，刷新后从 checkpoint 恢复 |
| HTTP 和取消 | `starter/server.mjs` | 本机监听、同源验证、输入大小限制，断开响应时请求取消 |
| 引擎与上下文 | `starter/runtime.mjs` | 服务端加载工作区和策略，处理 worker 生命周期。成功且清理确认后，下一轮沿用原生会话 |
| 历史和同步 | `sqlite-host.mjs` | 为公开事件分配唯一序号并提交，浏览器再收到消息和终态 |

本地示例只需三个 HTTP 接口。`GET /state` 返回公开快照，`POST /run` 接受 `{"input":"你好"}` 并逐行返回 JSON，`POST /reset` 接受 `{}`。每条 NDJSON 记录为 `{"event": …}` 或最后的 `{"outcome":"succeeded"}` 等终态。客户端按换行分帧，完整数据到达后再解析。提交请求需要相同 Origin，Content-Type 严格为 `application/json`。浏览器不传引擎命令、工作目录、模型凭据或审批决定。

要搭建类似 Ark 的三栏工作台，按[接入指南](integration.md)把已有会话导航、任务状态和产物入口接到 `AgentShell`。在业务页面中嵌入对话时，复用[助手侧栏](agent-panel.md)里的 React 或 Vue 组件。生产服务可以按照[快照与实时订阅](first-run.md#换成业务系统的实时会话)替换示例的单会话传输。

## 3. 换成真实模型

使用账号前先确认模型、用量与工作区授权。按照 [Kernel 真实引擎配置](https://github.com/shiluyuan/agent-kernel/blob/v0.7.0/docs/first-run.md#配置真实引擎) 安装所需引擎并创建私有的 kernel.json。策略名为 `default`、工作区名为 `project`，需要 `stream` 和 `native-resume` 两项能力。多 Agent 模板还需允许 `system-prompt`，供服务端为三位成员指定角色。将引擎所需的环境变量按配置逐项传给服务进程。密钥不要进入前端、Git 或命令历史。

在上节手动复制的独立示例应用目录执行以下命令。使用 `create-agent` 生成项目时，最后一行请改为 `npm run start:configured`，生成项目的普通 `npm start` 强制使用回显。把路径和模型名替换成当前部署的实际值。若在 UI Kit 源码根目录启动，请将最后一行换成 `npm run starter`。

```sh
export KERNEL_CONFIG=/absolute/path/to/kernel.json
export KERNEL_BACKEND=dsh
export KERNEL_MODEL=your-model
WORKER="${KERNEL_BIN:-$KERNEL_DIR/bin/agent-kernel}"
if [ -z "${KERNEL_BIN:-}" ] && [ ! -x "$WORKER" ]; then WORKER="$KERNEL_DIR/target/release/agent-kernel"; fi
"$WORKER" doctor --json --config "$KERNEL_CONFIG"
npm start
```

| KERNEL_BACKEND | 需要准备 |
| --- | --- |
| `dsh` | SDK bridge，独立 DSH_HOME，Responses 地址及对应凭据 |
| `claude` | SDK bridge，独立配置目录和支持 Messages 的模型服务 |
| `codex` | Codex app-server，可用的 CLI 授权和受信任的模型设置 |

先发送「记住编号 ALPHA-42，只回复收到」，再发送「返回上一条的编号」。第二条提示不带编号，可用于确认同一原生会话的续接。回显模式不会回答问题。要切回本地回显，退出后运行 `unset KERNEL_BACKEND KERNEL_CONFIG KERNEL_MODEL` 再启动。

## 4. 上线前要替换的部分

此示例限定单人、单标签、本机使用，一次只接收一个任务。内存 SQLite 在服务退出时清空。不要直接开放到公网。宿主拒绝并发提交，遇到审批或提问会请求取消。它只投影消息正文和运行状态。真实模型的回复仍可能包含工作区内容，请只授权适当的数据。

- 添加身份验证、会话归属检查和受限工作区。服务端选择策略，客户端只提交用户输入与明确的交互选择。
- 将 SQLite 换成按用户与会话隔离的持久化存储，同时保存最后一次有效原生会话绑定。参考[协议与恢复](protocol.md)。
- 按[事件接入](events.md)给工具、审批和交付增加授权与脱敏。给长任务添加后台执行、重连和[历史分页](history-pages.md)。
- 改用 Vue 时保留宿主协议，按[现有应用接入](first-run.md)使用 Vue 入口。仅需内核投影时可以只安装 [Core](modules.md)。

源码回归使用 `KERNEL_DIR=/absolute/path/to/kernel CHROMIUM_PATH=/path/to/chromium node test/starter.mjs`。追加安装后的 server.mjs 路径可直接检查发行包里的示例。


## 5. 启动排错

| 现象 | 核对方法 |
| --- | --- |
| 进程提示找不到 worker 或 `bindings/node` | 执行 `ls "$KERNEL_DIR"/{bindings/node/index.mjs,examples/echo-bridge.mjs}`，检查路径指向解压后的根目录，再确认二进制可执行 |
| 页面没有侧栏 | 核对地址的 `?mode=side`、当前运行的 `server.mjs` 以及源码提交。旧版 starter 和先前复制的目录不会因为重装包自动升级 |
| POST 返回 403、409 或 400 | 403 检查 Host、Origin 和 Content-Type，409 等待当前执行完成，400 检查 JSON 和输入是否为 1 至 4000 个字符的非空字符串 |
| 点击停止后状态还没变化 | 断开响应只发出取消请求，等待 `/state` 的 `busy` 变为 false，再检查终态 |
| 切换过程档位后仍无工具记录 | starter 默认只公开对话文本和运行状态。要显示真实工具和公开摘要，先在宿主完成授权与事件投影 |
