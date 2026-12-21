# 跨设备草稿同步

桌面上修改一份报告，手机打开同一份报告时可以直接接着写。两边各自离线编辑时，用户可以先核对差异，再选择保留哪一份。编辑内容和正式文件版本有独立的生命周期，同步草稿不会发布文件。

使用 `@shiluyuan/agent-ui-kit/core` 的 `createDraftSync<T>` 管理同步。React 和 Vue 的 `DraftSyncIndicator` 只接收状态和操作回调，适用于普通编辑页、侧栏和移动端。现有 `mountArtifactEditor`、聊天输入框和未接入的应用行为保持不变。

## 接入顺序

1. 以登录主体、工作空间、会话、文件和编辑类型区分草稿。每次打开编辑器创建一个控制器。宿主决定独立会话或敏感文件能否同步，未获授权时保留本地编辑路径。
2. 实现一次单文件读取和一次原子写入。读取包含 `{ scope, revision, draft }`。文件从未建立草稿时可返回 `revision: 0, draft: null`。每次提交、清除或过期都推进版本。服务端核对权限和版本，以免过期的客户端复活已删除的草稿。
3. 控制器先读取云端版本，写入采用完整工作副本。宿主在 `onChange` 中同步保存可恢复的本地快照。登录切换、会话关闭或文件切换时销毁旧实例。状态栏无需接触私有正文。

### 一个文本编辑器的适配器

以下函数将应用已有的网络、界面和本地存储能力接入控制器。TypeScript 类型用于连接已校验的数据。应用在网络和存储边界仍需核对字段、作用域、文件版本和大小。

```ts
import {
  createDraftSync,
  type DraftClock, type DraftLocal, type DraftMutation,
  type DraftSnapshot, type DraftSyncState,
} from "@shiluyuan/agent-ui-kit/core";

type Copy = Readonly<{ fileVersion: number; text: string }>;
interface Host {
  read(signal: AbortSignal): Promise<DraftSnapshot<Copy>>;
  write(change: DraftMutation<Copy>, signal: AbortSignal): Promise<DraftClock>;
  cache(value: DraftLocal<Copy>): void;
  show(state: DraftSyncState<Copy>): void;
  warnStorage(): void;
}

export function connect(host: Host, local?: DraftLocal<Copy>) {
  const sync = createDraftSync<Copy>({
    key: () => crypto.randomUUID(),
    read: signal => host.read(signal),
    write: (change, signal) => host.write(change, signal),
    equal: (a, b) => a.fileVersion === b.fileVersion && a.text === b.text,
    online: navigator.onLine,
    onChange(state) {
      const { draft, base, pending, synced } = state;
      try {
        host.cache({ draft, base, pending, synced });
      } catch {
        host.warnStorage();
      }
      host.show(state);
    },
  });

  const network = () => sync.setOnline(navigator.onLine);
  window.addEventListener("offline", network);
  window.addEventListener("online", network);
  const ready = sync.start(local);
  return {
    sync, ready,
    close() {
      window.removeEventListener("offline", network);
      window.removeEventListener("online", network);
      sync.dispose();
    },
  };
}
```

- 传入不可变快照。没有本地记录时调用 `start()`。离线镜像仅在包含 `base`、没有未确认写入且 `synced: true` 时自动跟随服务器。没有可信基线的本地改动遇到不同的已有版本将进入冲突状态。
- 编辑时调用 `sync.edit({ fileVersion, text })`。清空工作副本调用 `sync.edit(null)`。默认延迟 450 毫秒，连续输入只发送最新值。写入过程中继续修改时保留新的本地内容，等待在途请求完成后按新版本串行提交。
- `onChange` 在写入前提供包含客户端请求编号的 `pending`。保留它以及较新的本地编辑。请求结算后再次更新本地记录。回调应同步返回并自行处理存储异常。关闭前 `await sync.flush()`，返回 `false` 时提醒用户核对、等待或复制本地修改。直接调用 `dispose()` 会中止在途请求，不承诺已保存。
- 另一端变更只推送文件身份和版本号。对当前文件调用 `sync.refresh(revision)`，早于或等于已读取版本的通知将被忽略。重新聚焦、权限变更、流重置时调用无参数的 `sync.refresh()` 强制核对。
- 显示冲突时保留 `const reviewed = sync.getState().remote`，在宿主界面并排核对 `state.draft` 和 `reviewed?.draft`。显式确认后用 `sync.resolve("remote", reviewed)` 取用对端，或 `sync.resolve("local", reviewed)` 将本地编辑提交到已核对的版本。期间对端又更新时，旧确认不会生效。使用本地方案后仍需检查 `flush()` 结果。正式保存前另外核对文件版本和选区，使用独立的幂等编号。
- 本地缓存需区分主体并限制保留时间。用户退出或切换账号时清除有关缓存和预览。不得将草稿正文、身份令牌、文件选区写入诊断日志或全局事件。

### 与服务器的约定

写入请求包含 `expectedRevision`、`scope`、`clientInputId`、`draft`。服务器从认证信息确定访问范围，验证文件归属，并在同一事务中验证版本、检查幂等编号和写入数据。相同请求重试只产生一份修改。不同负载复用同一编号时拒绝。正常回执包含原 `scope` 和 `expectedRevision + 1`。清除和过期也保留单调递增的版本记录。应禁止浏览器缓存草稿响应。

| 情况 | 控制器行为 |
| --- | --- |
| 收到确认前断开 | 恢复后先读取。若下一版与待确认工作副本相同，直接确认。若原版本仍在，使用原编号重试。已出现其他修改时保留两端并等待核对 |
| HTTP 409 | 重新读取。两份不同则等待显式决定，禁止自动覆盖 |
| HTTP 401、403、404、410 | 清除已读取的远端内容并停止自动重试。保留未同步的本地编辑供宿主决定如何处理 |
| HTTP 408、429、5xx 或网络失败 | 默认按 1、3、10 秒最多自动重试三次。单次请求默认超时 15 秒。通过 `retryMs`、`timeoutMs` 调整。传 `retryMs: []` 关闭自动重试 |

适配器对失败的 HTTP 响应抛出携带数字 `status` 的异常。使用 `/core` 导出的 `retryAfterMs(response.headers.get("Retry-After"))` 把服务端等待时间附到异常的 `retryAfterMs` 属性。延迟期间网络恢复和手动刷新都会遵守这一时间。

## 紧凑状态栏

应用入口引入 `@shiluyuan/agent-ui-kit/styles.css`。从 `/react` 或 `/vue` 导入同名的 `DraftSyncIndicator`。可用 `labels` 覆盖状态文案及 `review`、`retry` 操作。只有在冲突或失败状态且提供相应回调时才显示按钮。

```tsx
<DraftSyncIndicator
  status={state.status}
  onReview={openComparison}
  onRetry={() => void sync.flush()}
/>
```

```vue
<DraftSyncIndicator
  :status="state.status"
  @review="openComparison"
  @retry="sync.flush()"
/>
```

## 验证方法

```sh
npm run build
node --test test/draft-sync.test.mjs
CHROMIUM_PATH=/usr/bin/chromium node test/draft-sync-browser.mjs
```

浏览器测试使用两个隔离的 Chromium 上下文，分别运行 1280 像素桌面与 320 像素窄屏的 React 和 Vue 页面，再交换两种框架。测试使用本机 HTTP 服务和合成内容，覆盖另一端打开、离线编辑、并发修改、确认前核对、回执截断后刷新和重复写入检查。实际服务的持久化、授权和保留期限由接入方独立验证。
