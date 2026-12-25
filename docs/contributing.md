# 开发、接入与发布验证

在源码目录用 Node.js 24 执行 npm ci 与 npm test。更改协议时更新 docs/contracts、适配器、归约与检查点，并用现有历史数据复测。变更视图时在 React 与 Vue 上验证同一组已授权事件。报告问题时附包版本、框架版本、精简的脱敏事件序列、期望和实际呈现。

| 场景 | 源码目录的验证入口 |
| --- | --- |
| 乱序、重传、快照、401/403、断线退避 | npm test |
| [Agent Demo 工作台](../demo/agent-demo/README.md)离线回放、图表筛选、导出与多种屏宽 | `npm run demo:agent` 构建单文件，`npm run test:agent` 运行浏览器测试 |
| 小屏、字体主题、卡片操作 | node test/browser.mjs |
| React / Vue 切换预设、问答重试和子执行待办 | node test/presentation-browser.mjs |
| Rust worker 经 SQLite、SSE 到审批卡，刷新后重放 | node test/interop.mjs 和 node test/vue-group.mjs |
| Ekko、Orca、OpenMausBot 的原生事件生产函数 | node test/upstream-presentation.mjs |
| 新项目安装发行包 | 按[首次接入](first-run.md)分别运行 React / Vue，向命令传入 Kernel 示例的真实 SQLite 文件；自动化入口为 node test/packed-pair.mjs UI.tgz EXTRACTED_KERNEL |

浏览器测试使用 CHROMIUM_PATH 指向 Chromium。跨仓测试使用 KERNEL_REPO、KERNEL_BIN 指定 Kernel 源码目录与 release 可执行文件。上游生产函数测试使用固定提交，设置和运行顺序见[CI 配置](https://github.com/shiluyuan/agent-ui-kit/blob/main/.github/workflows/test.yml)。

宿主上线验收使用部署所选的运行引擎、账号、反向代理、数据库和版本化产物存储。至少实际创建一轮、处理审批、取消一轮、断线重连、重新登录并读取旧会话。分别检查浏览器确认的动作与服务端真实回执。[详细验收记录](acceptance.md)

宿主事件映射放在 `src/adapters/`，共用 `draft.ts` 校验草稿。React 的 `conversation.tsx` 负责时间线布局，`conversation-row.tsx` 按事件选择呈现方式，`conversation-cards.tsx` 展示工具、产物和任务入口。输入框在 `composer.tsx`，审批和问答表单在 `interactive.tsx`。

宿主投影、SQLite 日志、历史回放和工作区呈现分别有独立的 `test/*.test.mjs`。新增场景可复用 `test/support/scenario.mjs` 的事件和渲染辅助函数，运行 `npm test` 会自动发现这些测试。

核心回放入口在 `src/core/reducer.ts`，负责顺序、去重和运行状态。`entry-reducer.ts` 根据事件更新具体的消息、审批、工具和产物条目。
