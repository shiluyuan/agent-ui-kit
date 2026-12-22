# React 与 Vue 分组会话示例

Linux 上将本次源码的 agent-kernel、agent-ui-kit 放在同一目录。使用 Node.js 24.9+、npm 和 Rust。命令从 UI Kit 根目录运行。初次安装使用同一份源码打出的两个 npm 包，不会改变项目的依赖清单。

```sh
set -e
export KERNEL_DIR="$(cd ../agent-kernel && pwd)"
export KERNEL_BIN="$KERNEL_DIR/target/release/agent-kernel"
(cd "$KERNEL_DIR" && cargo build --locked --release)
npm ci
npm run build
packs=$(mktemp -d)
npm pack "$KERNEL_DIR/bindings/node" --ignore-scripts --pack-destination "$packs"
npm pack "$KERNEL_DIR/bindings/host" --ignore-scripts --pack-destination "$packs"
npm install --no-save --package-lock=false --ignore-scripts "$packs"/*.tgz
AGENT_FRAMEWORK=react node examples/workspace/sessions/server.mjs
```

打开终端显示的本机地址。试着输入消息、保留下一条草稿、切换会话、查看问题、移动到侧栏。分享演练的接收人填 `local`。切换到 Vue 时先停止服务，再运行 `AGENT_FRAMEWORK=vue node examples/workspace/sessions/server.mjs`。默认回显不访问外部模型。默认 SQLite 是临时文件，退出服务时删除。可设置仅由当前账号读取的 `HOST_DB` 以便重启后继续查看。

## 配置实际引擎

把 `KERNEL_CONFIG` 设为私有配置文件的绝对路径，指定 `KERNEL_BACKEND` 和 `KERNEL_MODEL`。引擎可选择 codex、claude、dsh 或 bridge-v1。使用 bridge-v1 还需 `KERNEL_AGENT_REF`。示例配置要求工作区 project、策略 default，并开启 stream 能力。模型接入由 Host 所在服务器决定。凭据只在服务端配置。

```sh
AGENT_FRAMEWORK=react node examples/workspace/sessions/server.mjs --configured
```

## 浏览器验收

先将 `CHROMIUM_PATH` 设为可执行文件路径。前两条不使用外部模型。第三条会按配置向引擎发送四条合成问题，要求运行时留出足够时间在第一轮执行中排队。它同时检查模型答案、离线恢复、二次发送次数、分享撤销和刷新后的草稿。可选 `SESSION_PROOF` 保存截图，`SESSION_VIDEO` 保存视频。视频录制需要 Playwright 的 ffmpeg。

```sh
node test/conversation-workspace-browser.mjs
node test/sessions-browser.mjs
node test/sessions-browser.mjs --configured
```

## 接入产品

本机示例仅监听 127.0.0.1，使用单一临时身份，只允许同源操作。生产挂载前按[接入文档](../../../docs/conversation-workspace.md)替换登录、权限、文件解析与存储策略。主对话与侧栏使用一个控制器，状态变更只查询当前会话和目录增量。未发送的文本由本页 sessionStorage 保存。示例没有上传原文件或自动启用技能、续答与在线模型。

## 试用记忆和版本

以下命令使用本机回显。将首行的 react 换成 vue 可切换框架。服务在本机以单用户身份运行，请用合成内容。

```sh
SESSION_CONTEXT=1 SESSION_MEMORY=1 AGENT_FRAMEWORK=react node examples/workspace/sessions/server.mjs
```

- `SESSION_CONTEXT=1` 仅适用于本示例的 `bridge-v1`。它允许工作区重建有预算的历史并从纯文本回答重新生成、查看版本和编辑分支。回显引擎会显示传入的上下文。
- 叠加 `SESSION_MEMORY=1` 后，可以在输入区查看、更新和删除个人记忆，或仅本次停用。两项默认关闭。
- 在浏览器环境运行 `node test/sessions-browser.mjs --versions`，自动验证两个框架的个人记忆操作、重新生成、历史版本、编辑分支、刷新和草稿隔离。追加 `--configured` 使用已配置的实际 bridge，每个框架发送三次合成请求。输出目录按场景分开指定，避免视频重名覆盖。
- 运行 `node test/turn-display-browser.mjs` 检查 380 和 1280 像素布局、三档过程、设置和专业结果预览。使用合成事件和文件，不连接外部模型。
