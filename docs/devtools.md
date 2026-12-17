# 在本地检查 Agent 事件

用这个面板核对事件到达的顺序，定位首字慢、重连后出现重复事件、多个会话串线等问题。React 和 Vue 模板使用同一个面板。面板只检查页面收到的事件，无法还原服务端未发送的内容。

## 在生成的项目中打开

进入[生成的项目](create-agent.md)，完成依赖安装和本地回显配置。停止已有开发服务器，运行以下命令。

```sh
npm run dev:inspect
```

1. 打开终端打印的本机地址，用测试数据发送一条消息。单击屏幕右侧中间的「调试」。面板收起时也会记录当前页面收到的事件。
2. 选择会话，例如 `S1`。列表按接收顺序排列，最新的一条在上方。左侧显示会话、运行别名和会话内序号，右侧显示延迟和事件来源。
3. 单击「暂停」冻结当前视图。在「从头」之后逐次单击「下一步」，观察第一条助手消息和最终状态何时出现。用「上一步」回退，统计值也会随游标变化。
4. 暂停时，页面仍可接收事件，「+N」表示所有会话新增的条数。单击「继续」跳到最新位置。回放只改变面板视图，不会再次调用模型、执行工具或提交审批。
5. 单击「导出 JSON」保存当前筛选结果中截至游标的事件。按 Esc 或单击关闭按钮收起面板。单击「清空」只清除本页的调试记录，宿主会话保持不变。

调试命令使用本地回显。停止服务后用 `npm start` 正常启动，即可关闭面板和事件监听。直接从 UI Kit 源码运行时，可在[本地回显环境](starter.md)使用 `AGENT_INSPECT=1 npm run starter`。常规启动不会加载调试资源。

## 如何读数

| 指标 | 计算方式 |
| --- | --- |
| 首字 | 按最近收到的非重复事件确定运行，从其 `run.started` 到首个助手 `message.delta` 或 `message.completed`。用户消息、思考摘要和工具事件不计入。只检查角色及类型，不读取正文，因此空片段和中间说明也会计入。 |
| 总耗时 | 从同一次运行开始到首个终态 `run.status`，包括 `succeeded`、`failed`、`cancelled`、`interrupted`、`ended`。 |
| 延迟 P95 | 对筛选范围内的去重实时事件，用浏览器接收时间减去 `createdAt`，取第 95 百分位。排除历史、重放、缺少时间和负值。两端时钟差异会影响读数。 |
| 重复 / 冲突 | 在当前窗口内，首次遇到的会话和序号组合计入统计。相同组合再次到达时，若运行、事件类型、角色或状态不同，标为冲突，否则标为重复。面板保留这些行，耗时统计只计算第一次。正文差异不会触发冲突。 |

首字和总耗时优先采用事件时间。如果某个端点缺失时间且两端都是实时事件，改用接收时间。缺少开始事件、尚未收到对应事件或时间差为负时显示「—」。检测首字前请先选定会话，并核对指标旁的运行别名。加载历史后看到较长耗时，先确认来源和时间戳。

## 接入自己的页面

在本地开发入口引入 [面板模块](../examples/devtools/index.js)，让打包器处理相对引用的 CSS。等页面有 `document.body` 后挂载一次，在销毁页面或热更新时调用返回的卸载函数。生成项目已完成挂载，无需重复执行。

```js
// 以 UI Kit 仓库根目录下的开发入口为例
import { mountDevtools } from "./examples/devtools/index.js";

const unmount = mountDevtools();
const report = (detail) =>
  window.dispatchEvent(new CustomEvent("agent:diagnostic", { detail }));

const ids = { sessionId: "test-session", runId: "test-run", source: "live" };
const start = Date.now() - 500;
const time = (ms) => new Date(start + ms).toISOString();
report({ ...ids, sequence: 1, type: "run.started", createdAt: time(0) });
report({ ...ids, sequence: 2, type: "message.delta", role: "assistant", createdAt: time(180) });
report({ ...ids, sequence: 3, type: "run.status", status: "succeeded", createdAt: time(490) });
// 页面销毁时调用 unmount()
```

这三条测试数据应显示首字 180 ms、总耗时 490 ms。实际接入可参考[模板适配器](../examples/observe.js)。每次只发一个对象，使用[事件协议](contracts/ui-event.schema.json)中的事件类型和正整数序号。没有运行的会话事件可传 `runId: null`。来源可选 `live`、`history`、`replay`，默认 `live`。未知事件类型或非法编号会被忽略。

## 隐私和容量

- 仅在受信任的本地页面启用。页面中其他脚本也能读取或发送 `agent:diagnostic`。只传不含业务信息的标识和必要元数据，切勿广播原始请求、密钥、消息正文、文件路径、工具输入输出或审批内容。面板不参与权限判断。
- 面板仅保留白名单字段。会话和运行使用内存中的映射，在界面和导出中替换为 `S1`、`R1` 等别名。下载的 `agent-diagnostic.json` 包含版本、淘汰总数、指标和事件元数据，时间仅保留相对接收偏移和延迟。面板不会上传记录或写入浏览器持久存储。
- 实时缓冲区跨会话最多保留 1000 条，暂停时另有一份冻结视图。底部会提示已淘汰的条数。所选会话全部淘汰后，面板和导出保持为空，需手动切换会话。时间线只渲染游标前最近 100 条，使用「从头」和「下一步」可查看更早的记录。导出包含当前筛选和游标范围内的全部保留行。刷新页面会清空诊断数据。

## 维护者验证

在 UI Kit 源码根目录执行 `CHROMIUM_PATH=/path/to/chromium node test/devtools-browser.mjs`。该测试使用合成事件，覆盖桌面及窄屏、会话隔离、容量上限、去重与冲突、暂停回放和脱敏下载，无需模型凭据。
