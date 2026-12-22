import { renderPersonalMemory } from "./memory.js";
import { renderVersions } from "./versions-render.js";
import { renderDisplayControls, turnVariables, type TurnDisplay } from "./turn-display.js";
import { renderTurnProcess } from "./turn-process.js";
import type { ResultPreview } from "./window.js";
import type { Render } from "../decision-views.js";
import { createClientRequestId } from "../actions.js";
import { unsettled, type SubmissionStatus } from "./submission.js";
import type { DirectoryFilter } from "./directory.js";
import type {
  ConversationWorkspace as Workspace,
  ConversationWorkspaceView as View,
} from "./workspace.js";

const status: Record<string, string> = {
  succeeded: "执行成功",
  running: "执行中",
  failed: "执行失败",
  cancelled: "已停止",
  interrupted: "已中断",
  incomplete: "未完成",
  partial: "部分交付",
  pending: "待确认",
  unknown: "结果待核实",
};
const receipt: Record<SubmissionStatus, string> = {
  sending: "正在发送",
  checking: "正在核对",
  retryable: "未查到回执，可重试原请求",
  queued: "已排队",
  accepted: "已受理",
  submitted: "已提交，等待确认",
  rejected: "未受理",
  expired: "已过期",
  unconfirmed: "结果待核实",
};
const input = (e: Event) => (e.currentTarget as HTMLInputElement).value;
function form(run: (text: string) => unknown) {
  return (event: Event) => {
    event.preventDefault();
    const el = event.currentTarget as HTMLFormElement;
    const text = String(new FormData(el).get("text") ?? "").trim();
    run(text);
  };
}
function actions<T>(h: Render<T>) {
  return (
    text: string,
    run: () => unknown,
    disabled = false,
    attrs: Record<string, unknown> = {},
  ) =>
    h(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          run();
        },
        ...attrs,
      },
      text,
    );
}
function search<T>(h: Render<T>, title: string, query: string, run: (text: string) => unknown) {
  return h(
    "form",
    { class: "auk-cws-row", role: "search", onSubmit: form(run) },
    h("input", {
      type: "search",
      key: query,
      defaultValue: query,
      name: "text",
      placeholder: title,
      "aria-label": title,
      maxLength: 512,
    }),
    h("button", { type: "submit" }, "搜索"),
  );
}
function updateFilter(w: Workspace, s: View, patch: DirectoryFilter) {
  const filter = Object.fromEntries(
    Object.entries({ ...s.filter, ...patch }).filter(([, value]) => value !== undefined),
  );
  return w.filter(filter);
}
const filters = {
  unread: "未读",
  pending: "待我处理",
  running: "执行中",
  starred: "星标",
  archived: "归档",
};

export function renderSessions<T>(h: Render<T>, w: Workspace, s: View) {
  const button = actions(h);
  if (s.connection === "forbidden" || s.connection === "disposed") {
    return h(
      "div",
      { role: "status" },
      s.connection === "forbidden" ? "访问权限已变更，请重新进入" : "",
    );
  }
  const group = s.groups.find((item) => item.groupId === s.filter.groupId);
  const groupOptions = () =>
    s.groups.map((item) => h("option", { key: item.groupId, value: item.groupId }, item.name));
  const editForm = (label: string, value: string, save: (text: string) => unknown) =>
    h(
      "form",
      { class: "auk-cws-row", onSubmit: form((text) => text && save(text)) },
      h("input", {
        key: value,
        name: "text",
        required: true,
        maxLength: 128,
        defaultValue: value,
        placeholder: label,
        "aria-label": label,
      }),
      h("button", { type: "submit" }, label),
    );
  return h(
    "nav",
    { key: w.scopeKey, class: "auk-cws auk-cws-nav", "aria-label": "会话目录" },
    h(
      "div",
      { class: "auk-cws-row" },
      h(
        "select",
        {
          "aria-label": "会话分组",
          value: s.filter.groupId === undefined ? "*" : (s.filter.groupId ?? ""),
          onChange: (e: Event) =>
            updateFilter(w, s, { groupId: input(e) === "*" ? undefined : input(e) || null }),
        },
        h("option", { value: "*" }, "全部分组"),
        h("option", { value: "" }, "未分组"),
        ...groupOptions(),
      ),
      ...(w.features.send ? [button("新建会话", () => w.newSession())] : []),
      button("刷新", () => w.refresh(), s.loading),
    ),
    ...(w.features.groups
      ? [
          h(
            "details",
            { key: group?.groupId ?? "" },
            h("summary", {}, "管理分组"),
            editForm("新建分组", "", (name) =>
              w.updateGroup({ groupId: createClientRequestId(), name }),
            ),
            ...(group
              ? [
                  editForm("分组改名", group.name, (name) =>
                    w.updateGroup({ groupId: group.groupId, name }),
                  ),
                  button("解散分组，保留会话", async () => {
                    if (await w.updateGroup({ groupId: group.groupId, remove: true }))
                      await updateFilter(w, s, { groupId: undefined });
                  }),
                ]
              : []),
          ),
        ]
      : []),
    search(h, "搜索会话或问题", s.search, (query) => updateFilter(w, s, { query })),
    h(
      "div",
      { class: "auk-cws-row" },
      ...Object.entries(filters).map(([key, name]) => {
        const selected = s.filter[key as keyof DirectoryFilter] === true;
        return button(
          name,
          () => updateFilter(w, s, { [key]: selected ? undefined : true }),
          false,
          {
            key,
            "aria-pressed": selected,
          },
        );
      }),
    ),
    ...(s.inboxError ? [h("span", { role: "alert" }, s.inboxError)] : []),
    ...(s.error ? [h("span", { role: "alert" }, s.error)] : []),
    ...(!s.sessions.length
      ? [h("small", { role: "status" }, s.loading ? "加载中…" : "暂无会话")]
      : []),
    ...s.sessions.map((row) => {
      const key = row.sessionId;
      const title = row.title || "新会话";
      const meta = [
        row.starred && "★",
        row.archived && "已归档",
        row.unread && "未读",
        row.pending && "待确认",
        row.active && "执行中",
      ].filter(Boolean);
      return h(
        "div",
        { key, class: "auk-cws-item" },
        h(
          "button",
          {
            type: "button",
            class: "auk-cws-title",
            onClick: () => w.select(key),
            "aria-current": key === s.sessionId ? "page" : undefined,
          },
          h("span", {}, title),
          ...(meta.length ? [h("small", {}, meta.join(" · "))] : []),
        ),
        ...(w.features.edit
          ? [
              h(
                "details",
                {},
                h("summary", { "aria-label": "整理 " + title }, "整理"),
                h(
                  "div",
                  { class: "auk-cws-row" },
                  button(row.starred ? "取消星标" : "星标", () =>
                    w.updateSession(key, { starred: !row.starred }),
                  ),
                  button(row.archived ? "恢复" : "归档", () =>
                    w.updateSession(key, { archived: !row.archived }),
                  ),
                  h(
                    "select",
                    {
                      "aria-label": "移动 " + title,
                      value: row.groupId ?? "",
                      onChange: (e: Event) =>
                        w.updateSession(key, { groupId: input(e) || null }),
                    },
                    h("option", { value: "" }, "未分组"),
                    ...groupOptions(),
                  ),
                ),
                editForm("重命名", row.title, (text) => w.updateSession(key, { title: text })),
              ),
            ]
          : []),
      );
    }),
    ...s.drafts.map((key, index) =>
      button("本地草稿 " + (index + 1), () => w.select(key), false, {
        key: "local:" + key,
        "aria-current": key === s.sessionId ? "page" : undefined,
      }),
    ),
    ...(s.nextCursor ? [button("更多会话", w.more, s.loading)] : []),
  );
}

export function renderQuestions<T>(h: Render<T>, w: Workspace, s: View) {
  const button = actions(h);
  if (!s.sessionId || s.local || !w.features.questions) return h("div", {});
  return h(
    "nav",
    { key: w.scopeKey + s.navigation, class: "auk-cws", "aria-label": "问题索引" },
    search(h, "搜索当前会话的问题", s.query, (query) => w.findQuestions(query)),
    ...(!s.questionPage ? [button("查看问题", () => w.findQuestions(), s.searching)] : []),
    ...(s.searchError ? [h("span", { role: "alert" }, s.searchError)] : []),
    ...(s.questionPage && !s.questions.length
      ? [h("small", { role: "status" }, "没有匹配的问题")]
      : []),
    ...s.questions
      .slice()
      .reverse()
      .map((row) =>
        button(row.question || "未命名问题", () => w.jump(row.questionId), false, {
          key: row.questionId,
          class: "auk-cws-title",
          "aria-current": s.anchor === row.questionId ? "true" : undefined,
        }),
      ),
    h(
      "div",
      { class: "auk-cws-row" },
      ...(s.questionPage?.before
        ? [button("更早的问题", () => w.findQuestions(s.query, "older"), s.searching)]
        : []),
      ...(s.questionPage?.after
        ? [button("更新的问题", () => w.findQuestions(s.query, "newer"), s.searching)]
        : []),
    ),
  );
}

export function renderComposer<T>(h: Render<T>, w: Workspace, s: View) {
  const button = actions(h);
  const { draft, submission, navigation, sessionId } = s;
  if (!sessionId || !w.features.send) return h("div", {});
  const lock =
    unsettled(submission?.state) || (!draft.text.trim() && !draft.references?.length);
  const live = () => w.getSnapshot().navigation === navigation;
  const run = s.description
    ? s.description.active?.runId
    : s.sessions.find((row) => row.sessionId === sessionId)?.active?.runId;
  const canQueue =
    w.features.queue && (!w.features.describe || s.description?.capabilities.queue);
  const steering = s.controls.some(
    (item) =>
      item.input.sessionId === sessionId &&
      item.input.runId === run &&
      item.input.type === "steer" &&
      ["sending", "submitted", "checking", "unconfirmed"].includes(item.state),
  );
  const last = s.controls.filter((record) => record.input.sessionId === sessionId).at(-1);
  const unknown = last && ["unconfirmed", "submitted"].includes(last.state);
  const sent = last?.input.type === "steer" && last.state === "accepted";
  const stopped =
    last?.input.type === "cancel" &&
    s.window?.items.some((row) => row.runId === last.input.runId && row.status === "cancelled");
  const waiting =
    last?.input.type === "cancel" &&
    ["sending", "accepted", "submitted", "unconfirmed", "checking"].includes(last.state);
  return h(
    "section",
    { key: w.scopeKey + navigation, class: "auk-cws", "aria-label": "会话输入" },
    ...(s.controlError ? [h("span", { role: "alert" }, s.controlError)] : []),
    ...(s.localError ? [h("span", { role: "alert" }, s.localError)] : []),
    h("textarea", {
      rows: 3,
      placeholder: "输入消息",
      "aria-label": "输入消息",
      value: draft.text,
      onInput: (e: Event) => w.edit({ text: input(e) }, navigation),
      onCompositionStart: () => w.edit({}, navigation),
      onKeyDown: (event: KeyboardEvent & { nativeEvent?: KeyboardEvent }) => {
        if (
          event.key !== "Enter" ||
          event.shiftKey ||
          event.isComposing ||
          event.nativeEvent?.isComposing ||
          event.keyCode === 229
        )
          return;
        event.preventDefault();
        if (
          !event.repeat &&
          !lock &&
          !run &&
          live() &&
          s.description?.capabilities.send !== false
        )
          void w.send();
      },
    }),
    ...(draft.modelId ? [h("small", {}, "模型 · " + draft.modelId)] : []),
    ...(draft.skills ?? []).map((skill) =>
      button(
        skill.skillId + " · v" + skill.version + " ×",
        () =>
          w.edit(
            { skills: draft.skills?.filter((s) => s.skillId !== skill.skillId) },
            navigation,
          ),
        false,
        { key: "skill:" + skill.skillId, "aria-label": "移除技能 " + skill.skillId },
      ),
    ),
    ...(draft.references ?? []).map((file, i) =>
      button(
        file.resourceId + " · v" + file.version + " ×",
        () =>
          w.edit(
            {
              references: draft.references?.filter((_, index) => index !== i),
            },
            navigation,
          ),
        false,
        { key: i, "aria-label": "移除 " + file.resourceId },
      ),
    ),
    h(
      "div",
      { class: "auk-cws-row" },
      button(
        "发送",
        () => live() && w.send(),
        lock || !!run || s.description?.capabilities.send === false,
        { class: "auk-cws-primary" },
      ),
      ...(canQueue ? [button("排到下一轮", () => live() && w.queue(), lock)] : []),
      ...(run && w.features.control && s.description?.capabilities.cancel !== false
        ? [
            button(
              "停止",
              () => live() && w.control({ type: "cancel", runId: run, sessionId }),
              !!waiting && last?.input.runId === run,
            ),
          ]
        : []),
    ),
    ...renderPersonalMemory(h, w, s),
    ...(s.steering !== undefined && w.features.control
      ? [
          h(
            "div",
            { class: "auk-cws-row", key: s.description?.expectedTurnId },
            h("input", {
              "aria-label": "本轮补充",
              placeholder: "补充当前执行的要求",
              value: s.steering,
              onInput: (e: Event) => w.editSteering(input(e), navigation),
            }),
            button(
              "补充本轮",
              () => live() && w.steer(s.description?.expectedTurnId),
              !s.steering.trim() || steering,
            ),
          ),
        ]
      : []),
    ...(last?.input.type === "steer" && ["expired", "rejected"].includes(last.state)
      ? [
          h(
            "details",
            {},
            h("summary", {}, "本轮未收到，查看补充内容"),
            h("p", {}, last.input.text ?? ""),
            button("追加到草稿", () =>
              w.edit(
                { text: [draft.text, last.input.text].filter(Boolean).join("\n") },
                navigation,
              ),
            ),
          ),
        ]
      : []),
    ...(submission
      ? [
          h(
            "div",
            { class: "auk-cws-row" },
            h(
              "small",
              { role: "status" },
              receipt[submission.state],
              submission.receipt?.reason ? " · " + submission.receipt.reason : "",
            ),
            ...(submission.state === "unconfirmed" && w.features.check
              ? [button("核对回执", () => live() && w.check())]
              : []),
            ...(submission.state === "retryable"
              ? [button("重试原请求", () => live() && w.retry())]
              : []),
          ),
          ...(!submission.input.resumeRunId &&
          !submission.input.revise &&
          ["expired", "rejected"].includes(submission.state)
            ? [
                h(
                  "details",
                  {},
                  h("summary", {}, "比较未发送的内容"),
                  h("p", {}, submission.input.text),
                  button("恢复原文", () => live() && w.restore()),
                ),
              ]
            : []),
        ]
      : []),
    ...(s.queued ?? []).map((row) => {
      const clientKey = row.input.clientRequestId;
      const failed = row.state === "expired" || row.state === "rejected";
      return h(
        "details",
        { key: clientKey },
        h("summary", {}, receipt[row.state] + " · " + (row.input.text.slice(0, 40) || "附件")),
        h("p", {}, row.input.text),
        failed
          ? button("恢复排队原文", () => live() && w.restoreQueued(clientKey))
          : button("核对排队进度", () => live() && w.checkQueued(clientKey), !w.features.check),
      );
    }),
    ...(last
      ? [
          h(
            "div",
            { class: "auk-cws-row" },
            h(
              "small",
              { role: "status" },
              sent
                ? "本轮已收到"
                : stopped
                  ? "已停止"
                  : waiting && last.state === "accepted"
                    ? "已请求停止"
                    : receipt[last.state],
            ),
            ...(unknown && w.features.check
              ? [button("核对操作", () => w.checkControl(last.input))]
              : []),
          ),
        ]
      : []),
  );
}

const located = new WeakSet<HTMLElement>();
function locate(node: HTMLElement | null) {
  if (!node || located.has(node)) return;
  located.add(node);
  node.scrollIntoView?.({ block: "nearest" });
}

export function renderHistory<T>(
  h: Render<T>,
  w: Workspace,
  s: View,
  panel: TurnDisplay,
  renderResult: (preview: ResultPreview) => T,
) {
  const { mode, design, opened } = panel.getSnapshot();
  const button = actions(h);
  if (!s.sessionId) return h("div", { class: "auk-cws" }, "请选择会话");
  const { window: page, detail } = s;
  const pagingButtons = () =>
    h(
      "div",
      { class: "auk-cws-row" },
      ...(page?.before ? [button("更早记录", () => w.page("older"), s.reading)] : []),
      ...(page?.after ? [button("更新记录", () => w.page("newer"), s.reading)] : []),
      ...(page?.after || s.newer || s.anchor
        ? [button(s.newer ? "有新回复 · 回到最新" : "回到最新", () => w.jump(), s.reading)]
        : []),
    );
  return h(
    "section",
    {
      class: "auk-cws auk-cws-history",
      key: w.scopeKey + s.navigation,
      "aria-label": "问答历史",
      style: turnVariables(panel),
    },
    ...(panel.config ? [renderDisplayControls(h, panel)] : []),
    pagingButtons(),
    ...(s.deliveryError ? [h("span", { role: "alert" }, s.deliveryError)] : []),
    ...(s.windowError
      ? [
          h(
            "div",
            { role: "alert" },
            s.windowError,
            button("重试", () => w.jump(s.anchor)),
          ),
        ]
      : []),
    ...(!page && s.reading ? [h("small", { role: "status" }, "正在读取…")] : []),
    ...(page?.items ?? []).map((row) => {
      const open = detail?.runId === row.runId;
      const delivery = s.delivery?.runId === row.runId ? s.delivery : undefined;
      const deliveryState = delivery?.delivery ?? row.delivery;
      const deliveryLabel = deliveryState
        ? {
            complete: "交付完成",
            partial: "部分交付",
            waiting: "等待后台任务",
            ready: "准备交付",
          }[deliveryState]
        : "";
      const final =
        row.messageId &&
        row.version &&
        row.status === "succeeded" &&
        (!w.features.describe || s.description?.capabilities.share) &&
        (!deliveryState || deliveryState === "complete");
      const questionId = row.questionId;
      const anchor = s.anchor === questionId;
      return h(
        "article",
        {
          key: row.runId,
          class: "auk-cws-turn",
          "data-question": questionId,
          "aria-current": anchor ? "true" : undefined,
          ...(anchor ? { ref: locate } : {}),
        },
        h("strong", {}, row.question || "未命名问题"),
        h(
          "div",
          { class: "auk-cws-row" },
          h(
            "small",
            { "data-state": row.status },
            (status[row.status] ?? row.status) + (deliveryLabel ? " · " + deliveryLabel : ""),
          ),
          ...(w.features.delivery ? [button("核对交付", () => w.delivery(row.runId))] : []),
          ...(w.canResume(row.runId)
            ? [
                button(
                  "继续未完成的回答",
                  () => w.resume(row.runId, s.navigation),
                  unsettled(s.submission?.state) ||
                    (s.submission?.state === "accepted" &&
                      s.submission.input.resumeRunId === row.runId),
                ),
              ]
            : []),
          ...(w.features.details
            ? [
                button(
                  (open ? "收起过程" : "查看过程") +
                    (design.behavior.showToolCount && !(open && mode === "coarse")
                      ? " · " + row.toolCount + " 次调用"
                      : ""),
                  () => panel.show(row.runId),
                  false,
                  { "aria-expanded": open },
                ),
              ]
            : []),
        ),
        ...(open
          ? [
              h(
                "div",
                { class: "auk-cws-process" },
                ...(detail.page
                  ? [
                      renderTurnProcess(
                        h,
                        s.sessionId!,
                        row,
                        detail.page.events,
                        design,
                        mode,
                        opened,
                        panel.toggle,
                      ),
                    ]
                  : []),
                ...(detail.loading ? [h("small", { role: "status" }, "正在读取过程…")] : []),
                ...(detail.error ? [h("small", { role: "alert" }, detail.error)] : []),
                ...(detail.page?.nextCursor != null
                  ? [button("更多过程", () => w.details(row.runId, true), detail.loading)]
                  : []),
              ),
            ]
          : []),
        ...(delivery &&
        (delivery.unconfirmedTools || delivery.unavailableResults || delivery.tasks.length)
          ? [
              h(
                "small",
                { role: "status" },
                delivery.unconfirmedTools
                  ? "工具结果待核实"
                  : delivery.unavailableResults
                    ? "结果暂不可用"
                    : "任务状态",
                ...delivery.tasks
                  .filter((task) => task.required)
                  .map((task) => " · " + task.taskId + " " + task.status),
              ),
            ]
          : []),
        ...(row.answer ? [h("p", {}, row.answer)] : []),
        ...renderVersions(h, w, s, row),
        ...(w.features.result
          ? (row.files ?? []).map((file) =>
              button(
                (file.name ?? file.resourceId) + " · v" + file.version,
                () => w.readResult(row.runId, file),
                false,
                { key: JSON.stringify([file.resourceId, file.version]) },
              ),
            )
          : []),
        ...(s.result?.runId === row.runId
          ? [
              h(
                "section",
                { class: "auk-cws-result", "aria-label": "文件版本预览" },
                h(
                  "div",
                  { class: "auk-cws-row" },
                  h(
                    "strong",
                    {},
                    (s.result.name ?? s.result.file.resourceId) +
                      " · v" +
                      s.result.file.version,
                  ),
                  button("关闭预览", w.closeResult),
                ),
                s.result.text !== undefined
                  ? renderResult(s.result)
                  : h("pre", {}, s.result.error ?? "正在读取…"),
                ...(s.result.truncated ? [h("small", {}, "内容较长，当前为节选")] : []),
              ),
            ]
          : []),
        ...(final && w.features.share
          ? [
              button("分享此回答", () => {
                if (w.getSnapshot().navigation === s.navigation)
                  void w.previewShare({
                    runId: row.runId,
                    messageId: row.messageId!,
                    version: row.version!,
                    files: [],
                  });
              }),
            ]
          : []),
      );
    }),
    ...(page?.items.length && w.features.markRead
      ? [
          button("标记本页已读", () =>
            w.markRead(page.items.at(-1)!.lastSequence, s.navigation),
          ),
        ]
      : []),
  );
}

export function renderShare<T>(h: Render<T>, w: Workspace, s: View) {
  const { preview, state, shareId, recipient } = s.sharing;
  if (state === "closed") return h("div", {});
  const button = actions(h);
  const busy = state === "saving" || state === "revoking";
  const current = () => s.sharing === w.getSnapshot().sharing;
  const row = s.window?.items.find((item) => item.runId === preview?.runId);
  return h(
    "section",
    {
      key: w.scopeKey + s.navigation,
      class: "auk-cws auk-cws-share",
      "aria-label": "分享预览",
    },
    h(
      "div",
      { class: "auk-cws-row" },
      h("strong", {}, "分享单条回答"),
      button("关闭", () => current() && w.closeShare(), busy),
    ),
    ...(preview
      ? [
          h("small", {}, "仅包含以下正文和已选文件 · 版本 " + preview.version),
          h("p", {}, preview.text),
          ...preview.files.map((file) =>
            h(
              "small",
              { key: JSON.stringify([file.resourceId, file.version]) },
              (file.name ?? file.resourceId) + " · v" + file.version,
            ),
          ),
        ]
      : []),
    ...(preview && state === "preview"
      ? [
          ...(row?.files ?? []).map((file) => {
            const same = (item: typeof file) =>
              item.resourceId === file.resourceId && item.version === file.version;
            const selected = preview.files.some(same);
            return button(
              (selected ? "移除 " : "附加 ") + file.resourceId + " · v" + file.version,
              () =>
                current() &&
                w.previewShare({
                  runId: preview.runId,
                  messageId: preview.messageId,
                  version: preview.version,
                  files: selected
                    ? preview.files.filter((item) => !same(item))
                    : [...preview.files, file],
                }),
              false,
              {
                key: JSON.stringify([file.resourceId, file.version]),
                "aria-pressed": selected,
              },
            );
          }),
          h(
            "form",
            {
              class: "auk-cws-row",
              onSubmit: form((text) => {
                if (text && current())
                  void w.share({ recipientId: text, expiresAt: Date.now() + 86_400_000 });
              }),
            },
            h("input", {
              required: true,
              name: "text",
              "aria-label": "接收者",
              placeholder: "接收者",
            }),
            h("button", { type: "submit" }, "确认分享 24 小时"),
          ),
        ]
      : []),
    ...(busy || state === "loading" ? [h("span", { role: "status" }, "处理中…")] : []),
    ...(state === "error"
      ? [h("span", { role: "alert" }, "操作未确认，请核对权限和版本")]
      : []),
    ...(state === "unconfirmed" && recipient
      ? [
          h("span", { role: "alert" }, "分享结果待核实"),
          button("重试原分享", () => current() && w.share(recipient)),
        ]
      : []),
    ...(shareId
      ? [
          h("code", {}, shareId),
          ...(w.features.revoke
            ? [button("撤销分享", () => current() && w.revokeShare(), busy)]
            : []),
        ]
      : []),
    ...(state === "revoked" ? [h("span", { role: "status" }, "分享已撤销")] : []),
  );
}
