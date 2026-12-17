# 候选包联合验收

在 UI Kit 源码根目录运行。需要 Node.js 24.9+、npm、tar、Linux worker 对应的系统架构和 Chromium。先执行 `npm ci` 安装测试依赖。独立项目安装也需要 npm 源或完整的 npm 缓存。

先用可信来源的 SHA-256 清单核实所有输入。此命令会执行候选归档自带的 CLI 和测试服务。不要把校验与运行分给不同批次的归档。可先用此前产品实际锁定的 UI Kit，再用对外发行版复跑一次。两个基线都应保留各自的摘要和输出。

将下列示例路径替换为已验证的归档路径。候选目录包含从同一批源码打出的 UI Kit、Kernel Node 客户端和 Host SDK，文件名应与 [兼容性清单](../cli/compatibility.json) 一致。worker 目录需带有同名 `.sha256` 文件或 `SHA256SUMS`。

```sh
set -e
export CHROMIUM_PATH=/usr/bin/chromium
CANDIDATE=/absolute/path/to/candidate
WORKER=/absolute/path/to/agent-kernel-0.6.4-linux-x86_64.tar.gz
PREVIOUS_UI=/absolute/path/to/previous/shiluyuan-agent-ui-kit-0.14.0.tgz
(cd "$CANDIDATE" && sha256sum -c SHA256SUMS)
node test/product-matrix.mjs \
  "$CANDIDATE/shiluyuan-agent-ui-kit-0.15.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-kernel-client-0.7.0-rc.1.tgz" \
  "$CANDIDATE/shiluyuan-agent-host-0.1.0-rc.1.tgz" \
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
