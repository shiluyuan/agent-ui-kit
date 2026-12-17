# 候选包联合验收

在 UI Kit 源码根目录运行。需要 Node.js 24.9+、npm、tar、Linux worker 对应的系统架构和 Chromium。先执行 `npm ci` 安装测试依赖。独立项目安装也需要 npm 源或完整的 npm 缓存。

先用可信来源的 SHA-256 清单核实所有输入。此命令会执行候选归档自带的 CLI 和测试服务。不要把校验与运行分给不同批次的归档。可先用此前产品实际锁定的 UI Kit，再用对外发行版复跑一次。两个基线都应保留各自的摘要和输出。

将下列示例路径替换为已验证的归档路径。候选目录包含从同一批源码打出的 UI Kit、Kernel Node 客户端和 Host SDK，文件名应与 [兼容性清单](../cli/compatibility.json) 一致。worker 目录需带有同名 `.sha256` 文件或 `SHA256SUMS`。

```sh
set -e
export CHROMIUM_PATH=/usr/bin/chromium
CANDIDATE=/absolute/path/to/candidate
WORKER=/absolute/path/to/agent-kernel-0.6.4-linux-x86_64.tar.gz
PREVIOUS_UI=/absolute/path/to/previous/shiluyuan-agent-ui-kit-0.16.0-rc.1.tgz
(cd "$CANDIDATE" && sha256sum -c SHA256SUMS)
node test/product-matrix.mjs \
  "$CANDIDATE/shiluyuan-agent-ui-kit-0.18.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-kernel-client-0.7.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-host-0.3.0-rc.1.tgz" \
  "$WORKER" "$PREVIOUS_UI"
```

脚本在独立临时目录中执行，离开时清理。成功时最后一行以 `PASS product matrix` 开头，包含版本组合与四个候选归档的 SHA-256。

| 步骤 | 验收内容 |
| --- | --- |
| 生成与安装 | 使用候选包中的 CLI 创建工作台，核对归档原始字节、锁文件 SHA-512 和每个已安装文件，与源码的兼容性清单比对 |
| 运行时检查 | 启动器检查实际 worker 版本、配套客户端版本和已安装依赖 |
| [浏览器测试](workspace-browser.mjs) | 运行生成后的工作台服务。使用本机回显和临时的审批测试进程，检查会话隔离、SSE、侧栏、草稿、SQLite 重启、交互和停止 |
| [UI 升级与回滚](upgrade.mjs) | 两个独立应用按旧版、候选版、旧版顺序打开同一份 SQLite，核对审批、检查点和工具回执 |

浏览器测试会单独接入临时审批进程，因此使用生成项目中的 `examples/workspace/server.mjs`。安装检查另行执行 `start.mjs --check`。这套验收无需模型凭据，不会发起计费模型请求。Kernel 二进制升级和回滚另用 Kernel 仓库的 `test/upgrade.mjs` 验证。

## 独立模板与多成员回归

同一批已验证归档还可以在空目录分别生成六种模板，检查每个项目只安装所选框架。普通启动与调试启动都经过本机浏览器。接入真实宿主的模块检查见[三个宿主](consumers.md)。

```sh
node test/template-matrix.mjs \
  "$CANDIDATE/shiluyuan-agent-ui-kit-0.18.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-kernel-client-0.7.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-host-0.3.0-rc.1.tgz" "$WORKER"
```

检查并行讨论时，使用已解压的 worker 与相邻的 Kernel 源码。安装的 Host SDK 和客户端来自同一批归档。下列命令在 UI Kit 源码根目录运行，建议使用一次性干净检出。

```sh
export KERNEL_DIR=/absolute/path/to/agent-kernel-0.6.4-linux-x86_64
export KERNEL_BIN="$KERNEL_DIR/bin/agent-kernel"
export KERNEL_SOURCE="$(cd ../agent-kernel && pwd)"
npm install --no-save --package-lock=false --ignore-scripts \
  "$CANDIDATE/shiluyuan-agent-host-0.3.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-kernel-client-0.7.0-rc.1.tgz"
npm run build
node test/team-decisions.mjs
node test/team-roles.mjs
node test/devtools-browser.mjs
```

`team-decisions` 在 React 与 Vue 中模拟相同审批编号、逆序追问、单个回执丢失、单独取消和页面重载。`team-roles` 用本机 Codex 协议测试进程校验服务端角色、重启后的原生会话续接，以及缺少角色提示权限时拒绝执行。三位成员被拒绝时预期会有三条中断提示。这些测试不消耗外部模型额度。
