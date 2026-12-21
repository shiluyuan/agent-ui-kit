# 两轮单 Agent 演练与接入

[计划和验收标准](single-agent-upgrade.md) · [Host 跨轮接口](https://github.com/shiluyuan/agent-kernel/blob/main/docs/agent-turns.md) · [配置工作台](studio.md) · [协议恢复](ag-ui-recovery.md)

## 先跑通两轮

要求 Node.js 24.9+，从 UI Kit 源码根目录运行。配套版本为 UI Kit 0.24.0-rc.2、Host 0.5.0-rc.2、Kernel Client 0.7.0-rc.3。把两个仓库放在同一父目录。用 Host 安装包时，可省略 AGENT_HOST_DIR，需确保已在本项目中安装配套的 Host 和 Client。

```sh
npm ci
export KERNEL_REPO="$(cd ../agent-kernel && pwd)"
export AGENT_HOST_DIR="$KERNEL_REPO/bindings/host"
npm run demo:solo
```

打开终端输出的本机地址。启动后检查 select_period 等待操作，重载页面，选择日期并确认。合成数据为 7、11、24，正确总数是 42。核对事件、共享状态、图表、表格和重放。取消不发第二次模型请求。默认使用本地样例，不产生模型费用，也不会虚构用量。演练默认使用一个共享的内存会话，刷新保留状态，未配置 SOLO_DIRECTORY 时重启进程可重置。供应商响应不确定时先核对请求记录，演练不会自动重发。

使用真实模型时，安全地将测试密钥注入当前服务进程的 ARK_MODEL_API_KEY，然后执行 `npm run demo:solo -- --live`。这会消耗 OpenCode Go 额度。固定模型为 deepseek-v4.1-flash，只发送内置的合成问题、日期和工具数据。请勿填写业务资料。第一轮要求模型选择工具，第二轮传回真实工具结果并校验模型给出的数字。界面负责排版结论和绘图。事件回放使用记录的数据，回放速度与模型响应速度无关。不要把此单机示例直接暴露给公网。

## 断点续接与长期记忆

UI Kit 0.24.0-rc.2 配合 Host 0.5.0-rc.2。默认演练仍使用内存。如需进程重启后恢复，在配置好 AGENT_HOST_DIR 后启用独立目录。

```sh
export SOLO_DIRECTORY="$HOME/.local/share/agent-solo"
SOLO_THREAD=first npm run demo:solo
# 关闭进程后再次使用 first，可从已确认的步骤接续
SOLO_THREAD=second npm run demo:solo
```

打开每次启动给出的本机新地址。工作区文件、个人偏好与已确认的工作约定可跨线程查阅，提问、工具、状态、模型尝试和事件按线程分开。模拟和真实模型使用不同作用域。该演练固定单用户，目录只供本机试用。数据库和本机密钥文件需一起保护，生产应改用独立密钥管理并以登录主体建立作用域。不要把目录放进仓库。

1. 在「能力」记住一条统计口径。相同名称不能静默覆盖，点「修改」核对后再保存。点击「忘记」移除。命中后在本地展示，演练不会把记忆、编辑内容发给模型。默认使用本地概念与关键词。业务可在 Host memoryBank 注入已获准的向量模型。
2. 在选日期时关闭服务，使用同一目录和线程重开，输入仍按已提交状态恢复。若工具结果已保存，恢复第二轮只读原始预约输入。429、503 显示倒计时，冷却后可重试。结果未知须人工核对和确认，运行中的请求不会因刷新被重新提交。租约 90 秒，单阶段最多四次。只在用户重新点击时调用模型。
3. 完成后结论区是当前报告。「工作区文件」可打开配套渠道明细和其他线程的文件。选旧版可展开「对比最新版」，标出变化区间。图表始终基于原始工具输出，不会被手工改稿修改。多份文件可独立保存，每份最多 50 个版本。未保存的草稿只在当前页面保留。

复用组件时从 core 导入 mountRunRecovery 和 mountArtifactSet，引入公共 styles.css。前者接收宿主给出的状态和剩余等待时间，回调回传 revision 与 confirmUncertain。服务端必须重新核对权限、版本、冷却和次数。后者接收 files、read、save 和可选的 onEditing，按 ID 延迟读取，切换时取消旧读，编辑期间锁定文件选择。两者均返回卸载函数。可参考 examples/solo/app.js 和 workspace.mjs。

## 工作台与侧栏接入

从 0.23.0-rc.1 起，示例把工具权限、显示偏好、报告和诊断分开管理。桌面宽度足够时并排显示图表和明细，窄侧栏自动改为上下排列。正式回答使用 14px / 1.55，过程信息使用 12.2px。原始模型消息和工具回执留在事件流里。修改报告不会重写历史，也不会重新调用模型。

| 操作 | 如何验证 | 边界 |
| --- | --- | --- |
| 关闭日期工具 | 在「能力」中关闭，开始按钮停用。直接请求也会在模型调用前被拒绝 | Host 用 resolveCapabilities 生成带版本的目录，用 requireCapabilities 再次检查。启动后锁定本轮工具，过期的选择需重新加载 |
| 只看明细 | 在「能力」中选择「仅明细」并保存。刷新后保留。「恢复默认」重新显示图表和明细 | 这是个人显示偏好，不会发送给模型。默认只保存在当前进程，可选 SQLite |
| 修改报告 | 点击「编辑」，选中正文中的「工单」，输入「客户工单」，点击「替换选区」再保存。版本从 v1 变成 v2 | 仅处理纯文本。历史版本可查看，恢复 v1 会新建 v3。禁止静默覆盖另一窗口的修改 |
| 验证冲突 | 两个页面打开同一版本，分别编辑，第一个先保存。第二个保存时能同时看到最新内容和自己的草稿 | 核对后手工合并，再点保存。网络失败也保留当前页面中的草稿。关闭页面会丢失未保存内容 |
| 查看用量 | 打开「用量与耗时」，展开每轮 token 记录或导出 JSON | 分开显示宿主测得的模型往返、等待用户确认和处理工具结果的时间。等待包含页面重载和传输，演练没有模型时不虚构请求耗时 |

### 把版本化编辑器嵌入现有页面

在浏览器入口引入样式。每个挂载点绑定一份已授权的文档。React 在 effect 清理函数调用 dispose，Vue 在 onUnmounted 中调用。更换文档时先卸载，未保存时可用 onEditing 锁住切换操作。

```js
import "@shiluyuan/agent-ui-kit/styles.css"
import { mountArtifactEditor, checkTextHistory } from "@shiluyuan/agent-ui-kit/core"

export function attachReport(root, history, write, lockNavigation) {
  return mountArtifactEditor(root, {
    title: "分析报告",
    history: checkTextHistory(history),
    save: (change, signal) => write(change, signal),
    onEditing: lockNavigation
  })
}
```

首次加载传入 `[{ version: 1, text: "本日共受理 42 件工单。" }]`。保存时传 `{ baseVersion: 1, text: "修订的内容" }`，恢复时传 `{ baseVersion: 2, restore: 1 }`。正文上限 32,000 个 UTF-16 码元，换行使用 LF，不能全为空白。服务端在权限检查后，在同一事务内锁定该文档、读取历史、执行 `reviseTextArtifact(history, change)`，仅在 saved 时追加新版本，再返回完整的 `{ status, history }`。请对文档与版本设置唯一约束。不要将客户端传来的历史作为当前值。

- saved 表示已提交，unchanged 表示没有变化。冲突返回 conflict 和最新历史。如果 HTTP 层用 409，write 应把冲突响应解码为这个结果。其他错误抛出异常，保留可重试的草稿。
- 版本从 1 连续递增。示例限制每个报告 50 版，配置 SOLO_DIRECTORY 可跨重启保留。大文件、多人实时协同和持久化文档需要产品提供存储和授权。
- `agentDiagnostics(state, timings)` 接受 replayEvents 得到的状态以及可选的 modelMs 数组、userWaitMs 和 toolMs。仅输出计数、用量口径和时间，缺失值为 null。不同范围的快照和增量不能直接相加。含内容的事件详情保留在本地界面。

### 可选持久化与验收

本地示例仅有一个固定用户。通过 `SOLO_PREFERENCES` 指定可写的 SQLite 文件后重启服务，保存过的图表选项仍可读取。恢复默认会提交空偏好，原偏好版本仍在数据库内。生产接入必须由宿主从登录身份确定组织和用户。

```sh
# 先按上文配置 AGENT_HOST_DIR。需要浏览器时将 CHROMIUM_PATH 指向本机 Chromium。
npm run build
npm run test:solo
SOLO_PREFERENCES="$HOME/.agent-solo-preferences.sqlite" npm run demo:solo
```

`npm run test:solo` 使用固定样例，覆盖权限和过期版本、两次提交同一份工具结果、跨重启偏好、双窗口编辑、断网保存、移动端布局和回放。真实验收单独执行 `node test/solo-browser.mjs --live`，仅在受控进程中注入测试凭据。可设置 SOLO_VIDEO 为本机录像目录。不要把凭据、日志或录像提交到仓库。

## 把能力放进自己的产品

| 用途 | 接入点 | 行为 |
| --- | --- | --- |
| 产品菜单 | discoverAgent | 先查 supported、unsupported、unknown，再应用 allow、hide、fallback。兜底只适用于未知项。展示策略不影响历史或服务端授权 |
| 工作台和侧栏共享选择 | createSharedAgentState | load、save 返回版本和值。订阅单个字段。失败回到上次确认值，冲突刷新并保留 draft，用户核对后再保存 |
| 工具 | createFrontendTools | 只执行已登记、有 claim、通过输入校验和授权的工具。相同请求复用 Promise，超时或取消需工具配合 AbortSignal。按会话销毁，服务端负责持久去重 |
| 追问和审批 | mountActionForm | 日期、单选、多选、对象、文本和编辑。取消值为 null。过期、权限和答案格式需在服务端再次检查 |
| 动态界面 | createSurfaceRegistry | 组件名与版本必须在白名单。更新要递增 revision。无实现则降级提示，数据校验失败保留上一版。卸载时调用 dispose |
| A2UI | createFormSurface、encodeFormAnswers | 使用当前版本表单将选项还原为稳定 ID。失效视图拒绝提交。只接受适配器已实现的目录和字段 |
| 多媒体结果 | mountToolResult | 通过业务 resolve 把获准的媒体引用映射为工作台文件，提供 AbortSignal 和按需加载的 PDF 渲染器。不可直接信任模型给出的地址或脚本 |
| 诊断 | projectAgUiRun、createAgUiReceiver | 将受信任协议帧转换成公开事件。未完成工具显示等待操作，成功或暂停后只接受对应工具的回执。用量按供应商和模型记录，缓存和推理子项不重复累加。缺失计数不推断为零 |

```js
import {
  discoverAgent, createSharedAgentState, AgentStateConflict,
  createFrontendTools
} from "@shiluyuan/agent-ui-kit/core"

// api 为业务宿主提供的已认证接口，capabilities 来自 Agent 能力声明
const features = discoverAgent(capabilities, { allow: ["frontendTools", "state"] })
const shared = createSharedAgentState({
  load: signal => api.loadState(signal),
  async save(version, value, signal) {
    const response = await api.saveState({ version, value }, signal)
    if (response.status === 409) throw new AgentStateConflict()
    if (!response.ok) throw Error("保存失败")
    return response.json()
  }
})
await shared.refresh()
const stop = shared.subscribe(s => s.value?.date, showDate)

const tools = createFrontendTools({ authorize: request => api.mayExecute(request) })
tools.register("select_period", {
  validate: input => input != null && typeof input === "object" &&
    !Array.isArray(input) && Object.keys(input).length === 0,
  run: async (_, {signal, idempotencyKey}) =>
    JSON.stringify(await chooseDate({ signal, idempotencyKey }))
})
async function respond(runId, toolCallId) {
  if (!features.visible("frontendTools")) return
  const request = await api.claim(runId, toolCallId)
  const reply = await tools.execute(request)
  await api.answer(runId, reply)
}
// 组件卸载时调用 stop()、shared.dispose()、tools.dispose()
```

从产品自己的认证服务获取 scope，claim、answer、prepare 的权限、超时和幂等约束见 Host 文档。不要将完整模型历史、原始私有推理、密钥或回执令牌放进 UI 事件。旧版严格校验器可能拒绝新增的 pendingToolCallIds 字段，升级时应同步更新生产者和消费端。回滚前先处理未完成动作并备份原库。

## 复验

从源码根目录执行，提前设置上述两个绝对路径。浏览器测试需要 Playwright Chromium 或 CHROMIUM_PATH。官方测试使用固定的上游源码归档，也可通过 AG_UI_ARCHIVE 指向本地匹配文件。

```sh
npm test
node test/ag-ui-official.mjs
node test/solo-browser.mjs
node test/agent-surfaces.mjs
```

设置 KERNEL_REPO 才会加跑官方客户端与 Host 的两条本地 HTTP/SSE 续接测试。设置 ARK_REPO 可再检查真实 ReadingSettings 组件。产品投影测试所需的 LOOM_REPO、MRI_REPO、KERNEL_REPO 和 ANSWER_FILE 见 test/product-projections.mjs，PGLITE_MODULE 可指向 PGlite 入口进行临时表验证。真实模型浏览器验收需显式执行 `node test/solo-browser.mjs --live`。本地业务接入参考 [示例服务](../examples/solo/server.mjs) 和 [浏览器渲染](../examples/solo/app.js)。

## 弱网恢复（0.22.0-rc.2）

httpEventSource 的第三个参数接受 requestTimeoutMs、idleTimeoutMs 和 maxBufferSize。默认请求超时 30 秒，SSE 连续 90 秒未收到任何字节会从已确认游标重连。注释心跳也会重置计时。默认解析缓冲上限为 4,194,304 个字符，溢出或分页游标循环会请求快照。401 和 403 仍走原有认证策略。429 和 503 遵守 Retry-After，支持秒数和 HTTP 日期。

```js
const source = httpEventSource(urls, "same-origin", {
  requestTimeoutMs: 30000,
  idleTimeoutMs: 45000, // 服务端每 15 秒发送心跳
  maxBufferSize: 8 * 1024 * 1024
})
```

已有业务流协议可像 Ark 一样从 core 导入 fetchEventStream(url, init, timeoutMs) 和 retryAfterMs(header)。前者只限制建立连接的时间，读取阶段需由业务处理心跳及取消。后者返回毫秒数。等待限流结束前请勿因网络恢复而提前重发。只用于可重放读取，不用于提交工具或模型请求。
