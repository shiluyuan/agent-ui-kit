# 桌面工作台、多引擎客户端和 Bot 消息应用

Orca 的结构化聊天需要展示原生权限和问答、追加上下文并审阅代码差异。AionUi 需要在同一窗口根据引擎能力显示操作。OpenMausBot 需要为多个 Bot 分别归约公共事件，并显示工具、产物和审批。UI Kit 的控件接受宿主授权的操作与资源引用，字体、颜色、间距和呈现方式由应用配置。

| 场景 | UI Kit 的接入点 |
| --- | --- |
| 选择外接引擎 | 宿主读取 Kernel 的策略目录与实际能力，将权限和引擎能力共同映射为控件参数。 |
| 给模型发图片或选区 | Composer 使用宿主选择器返回的资源 ID 与标签。宿主在发送时解析并授权。已提交消息可以在正文旁展示附件与引用。 |
| 审阅修改、查看命令输出 | 以独立事件保留差异和输出的顺序、关联标识与截断状态。不同应用可以隐藏视图或替换渲染器。 |
| 多 Bot、子任务和远程会话 | 使用 Bot、运行、消息、原生子执行和任务各自的标识。浏览器刷新后按会话检查点继续读取。 |

相关实现可对照 [Orca 的移动端问答与审批分流](https://github.com/stablyai/orca/blob/13828743bff224d19446f3993fc880eb59114255/mobile/src/session/native-chat/input/prompts/use-mobile-native-chat-prompt-cards.ts)、[AionCore 的会话事件](https://github.com/iOfficeAI/AionCore/blob/503a87199eb978790ca77675b39c84b241535bf3/crates/aionui-session/src/event.rs) 和 [OpenMausBot 官网所列仓库的事件定义](https://github.com/milind-soni/OpenMausBot/blob/f823428f138cd883b6c2ebfc37f21cc15642bce1/shared/runtime-events.ts)。

## 直接接入

```tsx
<AgentUI labels={zhCN} density="compact"
  tokens={{fontFamily: "Inter, system-ui", fontSizeBody: 14, accentColor: "#145372", borderRadius: 4}}
  display={{diffs: "summary", terminal: "detailed", inputReceipts: "hidden"}}>
  {run?.options && <RunOptions options={run.options}
    modeId={nextMode} onModeChange={setNextMode}
    onCommand={insertCommandInHostComposer} />}
  <Conversation state={state} pageSize={60} />
  <Composer sessionId={state.sessionId} actions={{send, pickAttachments}}
    capabilities={{send: true, pickAttachments: true}} />
</AgentUI>
```

`RunOptions` 的选择和命令通过宿主回调处理。可将选择保存到下一次执行请求；宿主可按权限过滤可选项，仅绑定自己提供的操作。图片、选区或业务文件通过 `pickAttachments` 返回 `{resourceId, label, mediaType?}`。用户可以移除已选资源，也可只发附件。宿主在接收 `send` 时重新验证资源、读取内容，并构造 Kernel 的输入块。字体、字号、间距、语义色和圆角按组件容器生效。[完整主题参数](theming.md)

`diff.updated` 以 `changeId` 替换当前版本。它可以是整轮补丁、文件补丁，或编辑前后的文本。`terminal.output` 的 `delta` 追加，`snapshot` 替换已有输出；浏览器只保留有界尾部。默认隐藏这两类视图。自定义代码评审、文件打开、PTY 按键等操作可接宿主自己的组件和鉴权。宿主发布公开事件前需要选择哪些正文、文件路径、补丁和命令输出允许进入该会话。

## OpenMausBot 已有事件总线

`@shiluyuan/agent-ui-kit/adapters/openmausbot` 导出 `projectMausEvent(frame, context)`。宿主用线程、Bot 与 turn 的对应关系提供授权 `runId`。对于缺少 item ID 的正文增量，提供与终稿一致的 `messageId`。投影保留工具身份、公开回答和运行结果。只有宿主明确识别并授权的命令输出可设置 `publishCommandOutput`。上游的原生 raw 字段、私有推理和合成答复不会进入聊天；工具审批和问答应通过宿主自己的请求关联表发布。相同上游 eventId 的重传由宿主事务去重。[上游 wire 类型](https://github.com/milind-soni/OpenMausBot/blob/f823428f138cd883b6c2ebfc37f21cc15642bce1/packages/phone-protocol/src/runtime-events.ts) · [可回放样例](examples/workspace.jsonl)

## 接已有客户端时的验收边界

| 输入与操作 | 当前可复用的行为 | 宿主接入点 |
| --- | --- | --- |
| Orca 工具调用先运行、再完成或失败 | 以 runId 和 callId 关联；无法确认的终态显示 unknown | 只提供已授权的输入与结果。原生 Diff 块可以没有 state，具体补丁走 diff.updated |
| OpenMausBot 收到增量、终稿、随后取消 | 同一消息归并；明确的 cancelled 结束会保留已生成内容，检查点恢复后仍为已取消 | 提供稳定的 Bot、turn 和消息标识，接回上游取消操作 |
| Bot 发起权限或结构化提问 | 标准审批与问答事件驱动 React/Vue 卡片和回执；多运行可独立等待 | 关联原生 requestId，提交用户的允许、拒绝或回答，收到权威回执再结束待办 |
| 运行重试、资源排队、用量或图片 | Kit 可以展示任务、用量和带版本的产物 | OpenMausBot 的相应原生帧需要宿主显式投影；图片经资源授权，区分单轮用量与线程累计用量 |

对照的源文件为 [Orca 结构化工具块](https://github.com/stablyai/orca/blob/aaec2627345edf09d6b53cc429183264a43d78b9/src/shared/agent-session/view/messages/structured-agent-session-tool-call-block.ts) 和 [OpenMausBot 事件类型](https://github.com/milind-soni/OpenMausBot/blob/d74d9cd5d8b6e2c939cdca619ca975f0664f84d6/packages/phone-protocol/src/runtime-events.ts)。CI 运行固定版本的上游工具与取消事件产生函数，随后经过 Kit 的投影、归约和检查点恢复。
