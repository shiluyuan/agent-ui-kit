# 两轮单 Agent 演练与接入

[计划和验收标准](single-agent-upgrade.md) · [Host 跨轮接口](https://github.com/shiluyuan/agent-kernel/blob/main/docs/agent-turns.md) · [配置工作台](studio.md) · [协议恢复](ag-ui-recovery.md)

## 先跑通两轮

要求 Node.js 24.9+，从 UI Kit 源码根目录运行。配套版本为 UI Kit 0.22.0-rc.2、Host 0.4.0-rc.2、Kernel Client 0.7.0-rc.2。把两个仓库放在同一父目录。用 Host 安装包时，可省略 AGENT_HOST_DIR，需确保已在本项目中安装配套的 Host 和 Client。

```sh
npm ci
export KERNEL_REPO="$(cd ../agent-kernel && pwd)"
export AGENT_HOST_DIR="$KERNEL_REPO/bindings/host"
npm run demo:solo
```

打开终端输出的本机地址。启动后检查 select_period 等待操作，重载页面，选择日期并确认。合成数据为 7、11、24，正确总数是 42。核对事件、共享状态、图表、表格和重放。取消不发第二次模型请求。默认使用本地样例，不产生模型费用，也不会虚构用量。演练使用一个共享的内存会话，刷新保留状态，重启进程可重置。供应商响应不确定时先核对请求记录，演练不会自动重发。

使用真实模型时，安全地将测试密钥注入当前服务进程的 ARK_MODEL_API_KEY，然后执行 `npm run demo:solo -- --live`。这会消耗 OpenCode Go 额度。固定模型为 deepseek-v4.1-flash，只发送内置的合成问题、日期和工具数据。请勿填写业务资料。第一轮要求模型选择工具，第二轮传回真实工具结果并校验模型给出的数字。界面负责排版结论和绘图。事件回放使用记录的数据，回放速度与模型响应速度无关。不要把此单机示例直接暴露给公网。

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
