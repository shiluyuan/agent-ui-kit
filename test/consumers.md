# 用候选安装包复验三个宿主

[consumers.mjs](consumers.mjs) 在独立的临时项目中安装 UI Kit 和 Kernel Node Client 两个 `.tgz`，核对 npm 锁文件中的 SHA-512、包内兼容表和实际 worker 版本。测试的组件、样式、SQLite 日志和 Node 绑定都从安装包读取。五组检查全部通过才输出含两个包的版本与 SHA-256 的 JSON。任何一项失败都会以非零状态退出。

## 环境

使用 Linux 或 macOS、Node 24.11+、npm、Chromium、独立测试 PostgreSQL，以及和候选包兼容的 Kernel 可执行文件。按各宿主的锁文件安装依赖，Tower 还需能解析工作区中的 `@tower/shared`。以下提交是可复验的基线，脚本也允许传入新版宿主目录。

| 宿主 | 参与验收的原生模块及检查 |
| --- | --- |
| [Tower a7d93d2](https://github.com/shiluyuan/tower/tree/a7d93d23f1c36fe06cd00672266fd5e5374bc5fc) | 录制的 Codex 通知经原生 normalizer、Bus、SessionReplay 和 ChatReducer，核对断线补帧、重复投递、工具 ID 和隐私过滤。再把同一批通知经 stdio 发给 Kernel worker，与 SQLite 回放结果对照。 |
| [MRI 042a387](https://github.com/shiluyuan/mri-data-agent/tree/042a38762c0c6357b369c0dcb2852fc16dc9b0a0) | 合成通知经 Codex、Claude 处理器及会话恢复逻辑，Codex 结果再与 worker 对照。另经 PostgreSQL Store、`write_artifact`、Fastify 和原生 ArtifactWorkspace 验证两份 SVG 的档案 ID、宽度与下载哈希。 |
| [Loom 4fdc0bc](https://github.com/shiluyuan/loom/tree/4fdc0bcf2e62edd6d9532b48d6e2c6e63e8dba5e) | 经 PGlite 迁移、任务和归档服务、Fastify 路由保存同一 HTML 的两个版本，在原生 HTMLViewer 核对两版独立内容。 |

## 执行

在 UI Kit 仓库根目录运行。只使用已确认来源的包与源码。数据库账号需要建表及创建和删除 schema 的权限，每次测试使用随机命名的独立 schema，正常退出会清理。测试不读取生产会话。

```sh
export LOOM_REPO=/path/to/loom
export MRI_REPO=/path/to/mri-data-agent
export TOWER_REPO=/path/to/tower
export MRI_TEST_DATABASE_URL="$TEST_POSTGRES_URL"
export KERNEL_BIN=/path/to/agent-kernel
export CHROMIUM_PATH=/path/to/chromium
node test/consumers.mjs /path/to/ui-kit.tgz /path/to/kernel-client.tgz
```

两个浏览器场景从 Vue 卡片进入原生 React 预览，刷新后再次打开，并检查错误版本或会话被测试宿主拒绝。测试宿主注入已授权的测试身份。本项覆盖安装包与原生模块的接入边界，未启动完整产品、生产鉴权或影像分析。模型输入使用合成通知或仓库录制帧，此入口会禁用可选的外部模型调用。单项调试见[宿主场景](../docs/host-scenarios.md)、[Tower](../docs/tower.md)和 [MRI](../docs/mri.md)。
