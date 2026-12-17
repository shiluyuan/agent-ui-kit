import type { Render } from "./decision-views.js";

// Preserve host-specific pending metadata. One streaming reply must never hide
// other requests, even when they all have the same sender.
export function partitionReplies<
  P extends { conversationId: string; messageId: string; acceptedAt?: string },
  M extends { id: string; createdAt: string },
>(
  conversationId: string,
  replies: readonly P[],
  messages: readonly M[],
  speakingIds: readonly string[],
  replyId: (reply: P) => string,
) {
  const streaming = new Set(speakingIds);
  const starts = new Map<string, string>(),
    details = new Map<string, P>();
  const waiting: P[] = [];
  if (replies.length) {
    const byId = new Map(messages.map((m) => [m.id, m]));
    for (const reply of replies) {
      if (reply.conversationId !== conversationId) continue;
      const id = replyId(reply);
      const acceptedAt =
        reply.acceptedAt || byId.get(reply.messageId)?.createdAt;
      if (streaming.has(id)) {
        details.set(id, reply);
        if (acceptedAt) starts.set(id, acceptedAt);
      } else if (!byId.has(id)) waiting.push({ ...reply, acceptedAt });
    }
  }
  return { waiting, starts, streaming, details };
}

export function replyDraft(
  mode: "retry" | "continue",
  input: string,
  answer: string,
) {
  if (mode === "retry") return input;
  if (!answer.trim()) throw Error("没有可续写的回复");
  const ending = answer
    .trimEnd()
    .slice(-500)
    .replace(/^[\udc00-\udfff]/u, "");
  return (
    "请从下面这段回复的末尾继续写，不要重复已有内容。\n\n" +
    ending
      .split("\n")
      .map((line) => "> " + line)
      .join("\n")
  );
}
export interface SingleAgentView {
  sessionId: string;
  revision: number;
  sessions: readonly { id: string; title: string }[];
  memories: readonly { id: string; content: string }[];
  turns: readonly {
    id: string;
    input: string;
    answer: string | null;
    status: string;
  }[];
}
export type SingleAgentAction =
  | { type: "switch" | "forget"; id: string }
  | { type: "remember"; id: string; content: string }
  | { type: "fork"; id: string; position: "before" | "after" };
export interface SingleAgentBarProps {
  view: SingleAgentView;
  busy?: boolean;
  onChange: (action: SingleAgentAction, draft?: string) => void;
}

export function renderSingleAgentBar<T>(
  h: Render<T>,
  { view, busy = false, onChange }: SingleAgentBarProps,
) {
  const turns = [...view.turns].reverse();
  const button = (text: string, click: () => void, disabled = false) =>
    h(
      "button",
      { type: "button", disabled: busy || disabled, onClick: click },
      text,
    );
  const form = (memory?: { id: string; content: string }) =>
    h(
      "form",
      {
        key: memory?.id ?? "",
        onSubmit: (e: Event) => {
          e.preventDefault();
          if (busy) return;
          const data = new FormData(e.currentTarget as HTMLFormElement);
          const id = String(data.get("id")).trim(),
            content = String(data.get("content")).trim();
          if (id && content) onChange({ type: "remember", id, content });
        },
      },
      h("input", {
        name: "id",
        maxLength: 48,
        placeholder: "名称",
        required: true,
        readOnly: !!memory,
        defaultValue: memory?.id ?? "",
        disabled: busy,
        "aria-label": "记忆名称",
      }),
      h("input", {
        name: "content",
        maxLength: 512,
        placeholder: "例如，优先使用中文",
        required: true,
        defaultValue: memory?.content ?? "",
        disabled: busy,
        "aria-label": "记忆内容",
      }),
      h("button", { type: "submit", disabled: busy }, memory ? "更新" : "记住"),
      ...(memory
        ? [button("忘记", () => onChange({ type: "forget", id: memory.id }))]
        : []),
    );
  return h(
    "div",
    { class: "auk-single", key: view.sessionId + ":" + view.revision },
    h(
      "select",
      {
        "aria-label": "切换会话",
        value: view.sessionId,
        disabled: busy,
        onChange: (e: Event) => {
          const id = (e.target as HTMLSelectElement).value;
          if (!busy && id !== view.sessionId) onChange({ type: "switch", id });
        },
      },
      ...view.sessions.map((s) =>
        h("option", { key: s.id, value: s.id }, s.title),
      ),
    ),
    h(
      "details",
      {},
      h("summary", {}, "历史与分支"),
      h(
        "div",
        { class: "auk-single-body" },
        h(
          "small",
          {},
          turns.length
            ? "最近 60 轮 · 修改或续写会在新分支生成草稿，确认后发送。"
            : "发送第一条消息后，可从这里创建分支。",
        ),
        ...turns.map((turn) =>
          h(
            "div",
            { key: turn.id, class: "auk-single-turn" },
            h("span", { title: turn.input }, turn.input),
            ...(turn.status !== "succeeded"
              ? [
                  h(
                    "small",
                    {},
                    turn.status === "cancelled"
                      ? "已停止"
                      : turn.status === "running"
                        ? "执行中"
                        : turn.status === "failed"
                          ? "失败"
                          : "已中断",
                  ),
                ]
              : []),
            button("编辑重发", () =>
              onChange(
                { type: "fork", id: turn.id, position: "before" },
                replyDraft("retry", turn.input, ""),
              ),
            ),
            ...(turn.answer
              ? [
                  button("继续生成", () =>
                    onChange(
                      { type: "fork", id: turn.id, position: "after" },
                      replyDraft("continue", turn.input, turn.answer!),
                    ),
                  ),
                ]
              : []),
          ),
        ),
      ),
    ),
    h(
      "details",
      {},
      h("summary", {}, "记忆 · " + view.memories.length),
      h(
        "div",
        { class: "auk-single-body" },
        h(
          "small",
          {},
          "同一助手跨会话使用，按相关性选取最多 8 条。更新同名项会覆盖旧值，忘记不会删除历史消息。",
        ),
        ...view.memories.map(form),
        form(),
      ),
    ),
  );
}
