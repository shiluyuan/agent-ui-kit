import {
  check,
  copy,
  count,
  id,
  stale,
  tasks,
  type ReadOptions,
  type WorkspaceCall,
} from "./common.js";
import type { Render } from "../decision-views.js";
import type { ConversationWorkspace, ConversationWorkspaceView } from "./workspace.js";

export interface PersonalMemory {
  id: string;
  content: string;
  expiresAt?: string | null;
  learning?: { hints?: readonly string[] } | null;
}
export interface PersonalMemories {
  revision: number;
  items: readonly PersonalMemory[];
}
export type PersonalMemoryEdit =
  | { action: "forget"; key: string }
  | {
      action: "remember" | "correct";
      key: string;
      content: string;
      hints?: readonly string[];
      expiresAt?: string;
    };
export interface PersonalMemoryHost {
  listMemories?: WorkspaceCall<Record<string, never>, PersonalMemories>;
  changeMemory?: WorkspaceCall<
    { revision: number; update: PersonalMemoryEdit },
    PersonalMemories
  >;
}
export interface PersonalMemoryView {
  snapshot?: Readonly<PersonalMemories>;
  busy?: boolean;
  error?: string;
}

// Notes belong to the signed-in principal. Never include them in a persisted
// composer, event stream, version export or share request.
export function personalMemory(
  settings: ReadOptions & { host: PersonalMemoryHost; memory?: boolean },
  publish: () => void,
) {
  const jobs = tasks(settings);
  const { listMemories, changeMemory } = settings.host;
  let view: Readonly<PersonalMemoryView> | undefined,
    closed = false;
  function clear() {
    jobs.stop("notes");
    view = undefined;
  }
  function read(update?: PersonalMemoryEdit, revision?: number) {
    if (closed || !settings.memory || !listMemories || view?.busy)
      return Promise.resolve(false);
    if (update && (!changeMemory || !view?.snapshot || revision !== view.snapshot.revision))
      return Promise.resolve(false);
    const prior = view?.snapshot;
    const input = update ? copy({ revision: revision!, update }) : undefined;
    view = Object.freeze({ busy: true, snapshot: prior });
    publish();
    return jobs.run(
      "notes",
      (signal) => (input ? changeMemory!(input, signal) : listMemories({}, signal)),
      (result) => {
        check(
          count(result.revision) && Array.isArray(result.items) && result.items.length <= 128,
        );
        if (prior)
          check(
            input ? result.revision === prior.revision + 1 : result.revision >= prior.revision,
          );
        const keys = new Set<string>();
        for (const item of result.items) {
          check(
            id(item.id) &&
              !keys.has(item.id) &&
              id(item.content) &&
              (!item.expiresAt || Number.isFinite(Date.parse(item.expiresAt))),
          );
          keys.add(item.id);
        }
        view = copy({ snapshot: result });
        publish();
      },
      (reason) => {
        view = Object.freeze({
          error: stale(reason)
            ? "个人记忆已变化，请重新读取后再修改"
            : input
              ? "未能确认保存结果，请重新读取后核对"
              : "暂时无法读取个人记忆",
        });
        publish();
      },
    );
  }
  return {
    get: () => view,
    clear,
    open: () => read(),
    close() {
      clear();
      publish();
    },
    save: (edit: PersonalMemoryEdit, revision: number) => read(edit, revision),
    dispose() {
      closed = true;
      clear();
      jobs.dispose();
    },
  };
}

export function renderPersonalMemory<T>(
  h: Render<T>,
  w: ConversationWorkspace,
  s: ConversationWorkspaceView,
): T[] {
  if (!w.features.memory) return [];
  const panel = s.memory;
  const current = panel?.snapshot;
  const disabled = !!panel?.busy;
  function form(note?: PersonalMemory) {
    return h(
      "form",
      {
        class: "auk-cws-row",
        key: JSON.stringify([current?.revision, note?.id]),
        onSubmit: (e: Event) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget as HTMLFormElement);
          const key = note?.id ?? String(data.get("key") ?? "").trim();
          const content = String(data.get("content") ?? "").trim();
          if (current && key && content)
            void w.changeMemory(
              note
                ? {
                    action: "correct",
                    key,
                    content,
                    ...(note.expiresAt ? { expiresAt: note.expiresAt } : {}),
                    ...(note.learning?.hints ? { hints: note.learning.hints } : {}),
                  }
                : { action: "remember", key, content },
              current.revision,
            );
        },
      },
      ...(note
        ? [h("strong", {}, note.id)]
        : [
            h("input", {
              name: "key",
              required: true,
              maxLength: 96,
              placeholder: "名称",
              "aria-label": "记忆名称",
            }),
          ]),
      h("input", {
        name: "content",
        required: true,
        maxLength: 2048,
        defaultValue: note?.content,
        placeholder: "偏好或约定",
        "aria-label": note ? "修改 " + note.id : "记忆内容",
      }),
      h("button", { type: "submit", disabled }, note ? "更新" : "保存记忆"),
      ...(note
        ? [
            h(
              "details",
              {},
              h("summary", {}, "删除"),
              h(
                "button",
                {
                  type: "button",
                  disabled,
                  onClick: () =>
                    w.changeMemory({ action: "forget", key: note.id }, current!.revision),
                },
                "确认删除 " + note.id,
              ),
            ),
          ]
        : []),
    );
  }
  return [
    h(
      "div",
      { class: "auk-cws-row" },
      h(
        "button",
        {
          type: "button",
          "aria-expanded": !!panel,
          onClick: () => (panel ? w.closeMemories() : w.openMemories()),
        },
        panel ? "收起记忆" : "个人记忆",
      ),
      h(
        "button",
        {
          type: "button",
          "aria-pressed": s.draft.useMemory === false,
          onClick: () =>
            w.edit(
              { useMemory: s.draft.useMemory === false ? undefined : false },
              s.navigation,
            ),
        },
        s.draft.useMemory === false ? "本次已停用个人记忆" : "本次不用个人记忆",
      ),
    ),
    ...(panel
      ? [
          h(
            "section",
            { class: "auk-cws-notes", "aria-label": "个人记忆", "aria-busy": disabled },
            h("small", {}, "跨会话使用。修改或删除后，已有对话中的文字仍会保留。"),
            ...(panel.busy ? [h("small", { role: "status" }, "正在核对…")] : []),
            ...(panel.error
              ? [
                  h("span", { role: "alert" }, panel.error),
                  h("button", { type: "button", onClick: w.openMemories }, "重新读取"),
                ]
              : []),
            ...(current && w.features.changeMemory
              ? [...current.items.map((note) => form(note)), form()]
              : current
                ? current.items.map((item) =>
                    h("div", { key: item.id }, item.id + " · " + item.content),
                  )
                : []),
          ),
        ]
      : []),
  ];
}
