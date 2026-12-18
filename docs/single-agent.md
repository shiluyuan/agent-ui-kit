# 持久化单 Agent

[按产品和伙伴设置排版](typography.md) · 单 Agent 模板用顶栏 **Aa** 调整字号、行高和间距。主对话默认 14px / 1.55，侧边栏默认 13px / 1.5。支持 React、Vue 3、JSON 导入导出和本地保存。

要在工作台、编辑器或独立聊天里保留上下文，可以给 `chat`、`sidebar`、`floating`、`copilot` 加 `--durable`。四种形态均支持 React 和 Vue。默认模板仍使用内存，方便一次性演示。

## 快速启动

在有 Ark 锁定归档的仓库根目录执行以下命令。使用 Linux x86_64、Node 24.9+ 和 npm 11。每次生成都要使用新目录。

```sh
npm run create:agent -- ../my-agent --template sidebar --framework vue --durable
cd ../my-agent
npm ci
npm run check:agent
npm start
```

没有 Ark 时，按[项目生成器](create-agent.md)准备同一组归档。在 UI Kit 目录执行以下命令，四个变量填写对应的绝对路径。保留 worker 的 SHA256SUMS 或同名 .sha256 文件。

```sh
node cli/create-agent.mjs ../my-agent --template chat --framework react --durable \
  --kit "$UI" --host "$HOST" --client "$CLIENT" --kernel "$WORKER"
cd ../my-agent
npm install
npm run check:agent
npm start
```

组合为 UI Kit 0.19.0-rc.1、Host SDK 0.3.0-rc.1、Node 客户端 0.7.0-rc.1 和 worker 0.6.4。生成器只复制选用的框架。把新目录的锁文件和校验过的 vendor 一起保存到私有仓库。不要提交 .agent-data、模型密钥和私有配置。

## 检查操作

1. 打开终端给出的本地地址。发一条消息，关闭服务后重新执行 `npm start`。会话、已完成消息和显式记忆仍在。本地回显只返回原文。
2. 在「记忆」中填写名称和内容。可以更新或忘记，同名会覆盖。每个助手最多 32 条，单条最多 512 个字符。仅在配置模型后按相关性提供最多 8 条。忘记会停止以后从记忆表注入该项，历史消息、分支和外部模型已接收的内容仍可能包含原文。
3. 展开「历史与分支」。编辑重发保留目标问题之前的完整问答，继续生成保留目标回答并引用结尾。两者均先生成新分支和可编辑草稿。确认发送才调用模型。通过顶部选择框回到原会话。
4. 浏览器刷新不会停止正在执行的持久会话，连接恢复后按服务端快照追平。点击「停止」只取消当前请求。服务进程崩溃后，未完成轮次会标记中断，手动重发前请检查是否已有外部副作用。

服务端在 .agent-data 下按执行器、模型、端点、配置文件内容和可选的 AGENT_PROFILE 分区。本地回显单独存放。更换使用者或模型账号时必须换独立目录或 AGENT_PROFILE。数据库是本地明文文件，仅适用于可信的单人环境，同一数据库只允许一个进程写入。新建会话会保留共享记忆。前端显示最近 60 轮，模型从最近 96 个成功轮次选取有预算的上下文。编辑器内容和未发送的草稿不随服务持久化。

## 配置模型

按[引擎配置](starter.md)准备 KERNEL_DIR、KERNEL_CONFIG、KERNEL_BACKEND 和 KERNEL_MODEL 后运行 `npm run start:configured`。持久模式从宿主构建历史，每轮使用新执行，避免切分支时复用旧引擎会话。DSH 走 OpenCode Go 时，服务端配置 DSH_OPENAI_BASE_URL 为 `https://opencode.ai/inference/go/openai/v1`，DSH_OPENAI_API_KEY 通过进程环境注入，模型可选 `deepseek-v4.1-flash`。只在已授权模型和费用后启动。开启单轮聊天适配时，每次仅允许一个无工具的 Responses 请求。收到带 Retry-After 的 429 会保存冷却期限，最长一天。回显模式不会花费额度。

## 自己的界面

从 `@shiluyuan/agent-ui-kit/react` 或 `@shiluyuan/agent-ui-kit/vue` 导入 `SingleAgentBar`，加载 `@shiluyuan/agent-ui-kit/styles.css`。组件接收 `view`、`busy` 和 `onChange(action, draft?)`，不访问数据库。可在已有产品中只复用 core 的 `replyDraft` 和 `partitionReplies`。

```js
async function onChange(action, draft) {
  const { sessionId, revision } = currentView();
  const updated = await saveChange({ sessionId, revision, action });
  setView(updated);
  if (draft !== undefined) putIntoComposer(draft);
}
```

上例中的四个函数由业务层实现。服务端从登录态选取存储，核验权限和版本，调用 [Host SDK](https://github.com/shiluyuan/agent-kernel/blob/main/docs/single-agent.md) 的 change。遇到 409 拉取最新视图，保留尚未发送的内容，禁止自动重放写入。两个框架的完整接入分别在 examples/starter/app.jsx 和 examples/starter/vue-app.js。

## 开发验收

UI Kit 源码仓库完成构建、安装上述两个宿主包并配置 KERNEL_DIR、CHROMIUM_PATH 后，执行 `node test/single-agent.mjs` 验证双框架。执行 `node test/single-agent-dsh.mjs` 通过真实 DSH 与合成响应验证记忆、断线恢复、重复提交、停止与限流。测试不需要个人模型凭据。
