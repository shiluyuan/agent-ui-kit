import type { Render } from "../decision-views.js";
import type { ConversationWorkspace, ConversationWorkspaceView } from "./workspace.js";
import type { TurnSummary } from "./window.js";
import { unsettled } from "./submission.js";

export function renderVersions<T>(
  h: Render<T>,
  w: ConversationWorkspace,
  s: ConversationWorkspaceView,
  row: TurnSummary,
): T[] {
  const { description, navigation } = s;
  const caps = description?.capabilities;
  if (!caps || row.ownTurn === false) return [];
  const current = s.versions?.runId === row.runId ? s.versions : undefined;
  const change =
    w.features.send &&
    caps.send !== false &&
    row.version &&
    row.status === "succeeded" &&
    !row.toolCount &&
    !row.files?.length &&
    (!row.delivery || row.delivery === "complete");
  const blocked = unsettled(s.submission?.state);
  const button = (name: string, action: () => unknown, disabled = false, props = {}) =>
    h("button", { type: "button", onClick: action, disabled, ...props }, name);
  const actions: T[] = [];
  if (change && caps.regenerate && !description.active) {
    actions.push(
      button(
        "重新生成",
        () => w.revise(row.runId, "regenerate", undefined, navigation),
        blocked ||
          (s.submission?.state === "accepted" &&
            s.submission.input.revise?.runId === row.runId),
      ),
    );
  }
  if (w.features.versions && caps.versions) {
    actions.push(
      button(
        current ? "收起版本" : "回答版本",
        () => (current ? w.closeVersions() : w.versions(row.runId, false, navigation)),
        false,
        { "aria-expanded": !!current },
      ),
    );
  }
  const source = current?.items.find((item) => item.runId === current.selected) ?? row;
  if (
    change &&
    caps.branch &&
    source.status === "succeeded" &&
    source.version &&
    !source.toolCount
  ) {
    actions.push(
      h(
        "details",
        { class: "auk-cws-branch", key: source.runId },
        h("summary", {}, "编辑并分支"),
        h(
          "form",
          {
            onSubmit: (e: Event) => {
              e.preventDefault();
              const form = e.currentTarget as HTMLFormElement;
              const text = String(new FormData(form).get("branch") ?? "");
              if (text.trim()) void w.revise(source.runId, "branch", text, navigation);
            },
          },
          h("textarea", {
            name: "branch",
            "aria-label": "修改后的问题",
            defaultValue: source.question,
            required: true,
            rows: 3,
            maxLength: 20000,
          }),
          h(
            "div",
            { class: "auk-cws-row" },
            h(
              "small",
              {},
              source.runId === row.runId
                ? "从此问题前的对话开始，原会话保留。"
                : "使用选中版本的问题和之前的对话，原会话保留。",
            ),
            h("button", { type: "submit", disabled: blocked }, "在新会话发送"),
          ),
        ),
      ),
    );
  }
  if (!actions.length) return [];
  const result = [h("div", { class: "auk-cws-row auk-cws-revisions" }, ...actions)];
  if (current) {
    const selected = current.items.find((x) => x.runId === current.selected);
    result.push(
      h(
        "section",
        { class: "auk-cws-versions", "aria-label": "回答版本", "aria-busy": !!current.loading },
        h(
          "div",
          { class: "auk-cws-row" },
          ...current.items.map((item, i) =>
            button(
              i === 0 ? "当前回答" : "历史回答 " + i,
              () => w.selectVersion(item.runId),
              !!current.loading,
              { key: item.runId, "aria-pressed": item.runId === current.selected },
            ),
          ),
          ...(current.before
            ? [
                button(
                  "更早版本",
                  () => w.versions(row.runId, true, navigation),
                  !!current.loading,
                ),
              ]
            : []),
        ),
        ...(current.loading ? [h("small", { role: "status" }, "正在读取版本…")] : []),
        ...(current.error ? [h("small", { role: "alert" }, current.error)] : []),
        ...(selected
          ? [
              h(
                "div",
                { "data-version": selected.version },
                selected.answer ?? "此轮没有完整回答",
              ),
            ]
          : []),
      ),
    );
  }
  return result;
}
