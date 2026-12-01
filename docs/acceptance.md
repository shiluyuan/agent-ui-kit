# 实施与验收

文档阶段交付了可读协议、JSON Schema 和合成数据。下面的检查形成以后实现的验收门槛。运行样例校验能证明文档数据自洽，不能代替真实浏览器、引擎和线上宿主验收。

## 今天就能检查的契约

Python 3.10+，安装 `jsonschema[format]>=4.18,<5` 后在仓库根目录运行：

```sh
python docs/examples/check.py
```

检查器校验 schema、四份 JSONL、命名与作用域、工具和审批顺序、最终正文、后台任务跨轮归属，以及几个故意构造的无效样本。[单次工具调用](examples/conversation.jsonl)与[两个并行后台任务](examples/background.jsonl)可直接用于第一批组件测试。[可选能力样例](examples/optional-families.jsonl)覆盖并行问答与审批、计划修订、摘要、用量和宿主扩展。

## 实施次序

| 阶段 | 交付 | 通过条件 |
| --- | --- | --- |
| U1 · 事件与无 DOM 状态 | 类型、校验、归约、重放、选择器 | 错误批次原子拒绝；快照 + 增量 = 全量重放；未知扩展可降级 |
| U2 · React 与样式 | 默认会话、Composer、卡片、键盘操作、局部主题和可访问标签 | 相同数据在两个主题/密度/展示策略中运行，切换保持输入和焦点 |
| U3 · 来源与宿主 | Kernel 默认投影、AG-UI 适配器、传输示例 | 离线夹具 + 实际宿主订阅，source cursor、序号、版本和中断语义正确 |
| U4 · 可消费的发布包 | ESM、类型声明、独立 core/react 入口和 CSS、集成指南 | 从打包产物安装到独立 React 工程和 SSR 工程，core 可在纯 Node 导入 |
| U5 · 跨仓验收 | 真实引擎、宿主、浏览器的端到端记录 | 同一 UI 轮换 Codex、DSH、Claude，逐引擎记录已验证能力和缺项 |

## 高价值场景

| 输入与操作 | 可观察的结果 |
| --- | --- |
| 两次同名同参调用，其中一次等待权限、另一次失败 | callId 独立；审批不串卡；工具错误不必导致整轮失败 |
| 文本流中途掉线，重连含已见 delta，再收最终全文 | 正文只出现一份；网络断开只改变连接提示 |
| 两个问题与一个审批同时等待，先回答一个 | 其他两个各自 pending，已过期选项不能在后续执行生效 |
| 权限选项为 allow_once / allow_session / deny | 只显示当前授权选项，保留选项作用域；多设备重复提交能正确收敛 |
| 计划调整、步骤换序、delta 缺 baseRevision | 同一张卡刷新，步骤保持身份；缺基线时补取快照 |
| 两个后台任务未结束时发送新消息 | 新消息正常产生独立 Run，原任务卡保持关联；重试更换 currentRunId |
| 宿主保存 v1 和 v2 两个版本的产物 | 各版本有独立可授权入口，重复收同版本不多出卡片 |
| 上游先发参数 end、稍后拒绝执行 | 卡片先为“参数就绪”，之后显示拒绝；中间不曾错误宣告成功 |
| 视图将工具隐藏、审批移到 host 面板 | 日志可重放；面板仍可操作；切换到详细模式能看到对应结果 |
| 切换用户/会话后旧订阅仍短暂回调 | 不污染新状态、草稿或权限列表 |
| 自定义主题、浏览器深浅切换、200% 缩放、键盘和读屏 | 正文/控件/状态使用宿主字体；焦点和错误语义可识别；长内容局部滚动 |

## 交付记录

每次验收保存两个仓库的 commit、宿主版本、引擎/模型、浏览器、屏幕尺寸、启用的能力、期望/实际和复现夹具。性能测试使用固定规模历史和流式批次，报告首次重放用时、单批更新耗时、内存峰值和渲染次数。流速与硬件一并记录，再设置可比较的预算。针对包发布，分别检查 JavaScript/CSS 导出、peer dependencies、SSR hydration、窄屏和浏览器性能。引擎未原生支持的能力标记为 unsupported，尚未测试的标记为 unverified。

## 0.2.0 跨宿主验证

四份 JSONL 共 69 条样例事件，覆盖全部 32 种公共事件。每个中间位点均验证了建立检查点、恢复和继续重放。绑定资源的 Composer 在 Chromium 中完成选择、移除、再次选择、真实发送和正文附件呈现。字体、字号、深浅主题、按需显示、移动端宽度、授权按钮和分页也经过浏览器操作验证。

Rust → SQLite → SSE → React → Chromium 路径使用真实 Codex/Luna 回答并刷新恢复。独立场景使用 Ark 的原生 JobService、事件与 PGlite 创建两张任务卡，执行重试、修订、取消、状态恢复。Loom 的真实 Messages 队列接受原生 Codex 的当前轮回执，并保持下一轮输入排队。OpenMausBot 适配器使用其公开 wire 类型构造的回归数据，验证增量和完整快照、原生 item ID、工具回执及公开字段投影。外部 Claude 网关返回 403 的情况以无正文错误状态显示。[配套 Kernel 实测记录](https://github.com/shiluyuan/agent-kernel/blob/main/docs/release.md)

## 0.3.0 长会话与群聊稳定性

- 两个 Ark Bot 的事件交错时，按各自 runId 收尾。原始 run.ended 保留为“已结束，结果未确认”。随后收到的 Kernel 失败或宿主成功回执可以补全结果。检查点往返保留该状态，旧结束事件重放不会覆盖已确认结果。
- Node 24.22.3 下，将同一条助手消息拆为 10,000 个单字符增量，每批 100 条。在同一 Linux 环境分别构建 0.2.0 与 0.3.0，先预热一次，再各测三次。旧版保留 10,000 个去重标识，规范化事件占 1,917,784 字节。新版保留 256 个，占 49,153 字节。两版恢复的正文均为 10,000 个字符。这些字节只统计去重内容。新版三次端到端 reducer 重放的中位耗时为 161 ms，单批 P95 的中位数为 2.13 ms。耗时与测试机器有关。
- 当一条含 emoji 的事件本身超过 256 KiB 时，仍应用其正文。窗口内重复帧幂等，窗口外旧帧触发读取检查点，并从恢复游标订阅。SQLite 示例通过磁盘重开、读取尾部、损坏缓存及超前缓存恢复测试。
- 四份 JSONL 共 72 条，覆盖 32 种公共事件。React 18.3.1 和 19.2.0 分别通过 28 项测试、Chromium 桌面与移动宽度检查及跨仓库刷新测试。分别安装 npm 归档后，两个版本均通过服务端渲染。跨仓库浏览器测试在刷新前后检查同一条 Ark 未确认结束，收到成功回执后检查状态更新。
- 真实 Codex 0.147.0 使用 gpt-5.6-luna 回答 42，经 Rust、SQLite、SSE 到达 React，Chromium 刷新后再次显示 42。故障注入使用可重复的协议进程。

升级时先更新消费端及其 JSON Schema，再启用发送 ended 的 Ark 投影。宿主仍保留完整持久事件；SQLite 检查点可由事件日志重建。

React / Playwright 浏览器矩阵固定 Ubuntu 24.04。锁定的 Playwright 1.56.1 可在此版本安装 Chromium。GitHub 将 ubuntu-latest 升为 26.04 后，旧工作流在安装浏览器时提前退出。

## Vue 群聊与工作区变更

测试启动两个独立的 Rust worker。每个 ACP 测试进程使用相同的两个权限请求标识。浏览器分别作出决定，网络失败后以同一 clientRequestId 重试，并在另一个 Bot 仍待决时刷新。只允许全部批准的分支启动后续 worker。再次刷新时核对两组工具回执、后续回答和已验证的文件差异。断线、失败以及拒绝均可与正常完成分开观察。

在 UI Kit 的根目录执行以下命令，默认期望两个仓库位于同级目录。可将 KERNEL_BIN、KERNEL_REPO 和 CHROMIUM_PATH 指向本机安装。可选的 KERNEL_GROUP_LIVE_CONFIG 与 KERNEL_MODEL 让获批的后续 worker 使用真实 Codex 模型，两个前置 ACP 权限进程仍用于产生可重复的交错请求。可选 KERNEL_WORKTREE_PROOF 来自 Kernel 的真实 worktree 验收，既能显示原生 diff，也能显示宿主工具写入后读回的 Git diff。

```sh
npm ci && npm run build
KERNEL_WORKTREE_PROOF=/tmp/worktree-proof.json node test/vue-group.mjs
```

0.4.0 验收结果：真实 gpt-5.6-luna 经 Codex 调用受限宿主工具，在临时 worktree 中完成修改；主工作区保持干净，续接能取回上一轮的随机标识。另一轮真实请求通过 Vue 群聊的审批分支计算随机算式，浏览器刷新后保留回答和 Git 实盘差异。当前云端容器拒绝原生 Codex 工作区沙箱的 NETLINK_ROUTE 操作。独立的 GitHub Linux runner 使用 Codex 0.147.0 和固定的 Responses 测试响应验证了原生文件工具、逐行差异和续接。[原生工作区验收](https://github.com/shiluyuan/agent-kernel/actions/runs/46596351142)

Vue 3.3.13 和 3.5.46 的独立工程都能从 npm 归档导入组件，通过 TypeScript 检查并进行服务端渲染。浏览器仅导入 Vue 入口时不会把 React 打入 bundle。

跨仓库 Vue 作业使用 Ubuntu 26.04 runner 自带的 Chrome，并在该系统的原生沙箱运行 Codex。Ubuntu 24.04 runner 在同一个原生补丁测试中拒绝 bwrap 的 RTM_NEWADDR 操作。两组作业按各自运行环境验证，均使用原有系统隔离配置。
