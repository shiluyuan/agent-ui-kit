# 从空目录启动第一个 Agent 网页

先在本机完成一次消息收发，再接入模型。这个示例有一个 React 网页、一个 Node 宿主和一个真实的 Agent Kernel worker。首次启动使用本地回显，无需账号密钥、Rust 工具链或模型费用。

## 1. 安装两个发行包

准备 Linux x86_64、Node.js 24、npm、GitHub CLI 和有 UI Kit 仓库读取权限的账号。先用 `gh auth status` 确认已登录。下面的命令在空目录执行。它将两份校验文件放进不同目录，避免相互覆盖。已有两个归档和各自的 SHA256SUMS 时，把文件分别放进 kernel 和 ui 目录，略过下载步骤。

```sh
set -e
mkdir -p kernel ui
gh release download v0.6.4 --repo shiluyuan/agent-kernel --dir kernel
gh release download v0.13.2 --repo shiluyuan/agent-ui-kit --dir ui
(cd kernel && sha256sum -c SHA256SUMS)
(cd ui && sha256sum -c SHA256SUMS)
tar -xzf kernel/agent-kernel-0.6.4-linux-x86_64.tar.gz -C kernel
export KERNEL_DIR="$PWD/kernel/agent-kernel-0.6.4-linux-x86_64"
node "$KERNEL_DIR/examples/quickstart.mjs"
npm init -y
npm install ./ui/shiluyuan-agent-ui-kit-0.13.2.tgz react@19 react-dom@19
npm install --save-dev esbuild@0.25.12
npm pkg set 'scripts.start=node node_modules/@shiluyuan/agent-ui-kit/examples/starter/server.mjs'
npm start
```

看到 `Hello from Agent Kernel`、`succeeded` 和 `confirmed`，说明 worker 启动和清理正常。打开终端打印的 [本地页面](http://127.0.0.1:4180)。点击「试试 Markdown」再按 Enter。页面应显示你发出的内容和一条相同的回显。再发一条消息，刷新后两轮内容都应保留。「新会话」会清空本机示例的记录。

按 Ctrl+C 退出。重新打开终端时在应用目录执行 `KERNEL_DIR="$PWD/kernel/agent-kernel-0.6.4-linux-x86_64" npm start`。端口冲突时加上 `PORT=4181`。这个示例使用 Linux 包内的 Node 客户端，无需重复安装独立的客户端 tgz。

已有两个源码目录时，在 UI Kit 根目录运行以下命令。Kernel 根目录应已有 `cargo build --release --locked` 构建结果，或改用解压目录。

```sh
npm ci
KERNEL_DIR="$(realpath ../agent-kernel)" npm run starter
```

## 2. 改成自己的产品

安装包和源码均提供 `examples/starter/`，可以将其复制到应用中再改动。保留 SQLite 适配器相对路径。在第 1 步创建的空项目中执行以下命令。

```sh
mkdir -p examples
cp -R node_modules/@shiluyuan/agent-ui-kit/examples/starter examples/
cp node_modules/@shiluyuan/agent-ui-kit/examples/sqlite-host.mjs examples/
npm pkg set 'scripts.start=node examples/starter/server.mjs'
npm start
```

| 要改的功能 | 入口 | 责任 |
| --- | --- | --- |
| 品牌、推荐问题、输入交互 | `starter/app.jsx`、`starter/style.css` | 使用 AgentUI 和 Conversation，按事件顺序调用 applyEvents，刷新后从 checkpoint 恢复 |
| HTTP 和取消 | `starter/server.mjs` | 本机监听、同源验证、输入大小限制，断开响应时请求取消 |
| 引擎与上下文 | `starter/runtime.mjs` | 服务端加载工作区和策略，处理 worker 生命周期。成功且清理确认后，下一轮沿用原生会话 |
| 历史和同步 | `sqlite-host.mjs` | 为公开事件分配唯一序号并提交，浏览器再收到消息和终态 |

网页只需三个 HTTP 接口。`GET /state` 返回公开快照，`POST /run` 接受 `{"input":"你好"}` 并逐行返回 JSON，`POST /reset` 接受 `{}`。提交请求需要相同 Origin，Content-Type 为 application/json。浏览器不传引擎命令、工作目录、模型凭据或审批决定。

## 3. 换成真实模型

使用账号前先确认模型、用量与工作区授权。按照 [Kernel 真实引擎配置](https://github.com/shiluyuan/agent-kernel/blob/v0.6.4/docs/first-run.md#配置真实引擎) 安装所需引擎并创建私有的 kernel.json。策略名为 `default`、工作区名为 `project`，需要 `stream` 和 `native-resume` 两项能力。将引擎所需的环境变量按配置逐项传给服务进程。密钥不要进入前端、Git 或命令历史。

在已安装的示例应用目录执行以下命令。把路径和模型名替换成当前部署的实际值。

```sh
export KERNEL_CONFIG=/absolute/path/to/kernel.json
export KERNEL_BACKEND=dsh
export KERNEL_MODEL=your-model
"$KERNEL_DIR/bin/agent-kernel" doctor --json --config "$KERNEL_CONFIG"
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
