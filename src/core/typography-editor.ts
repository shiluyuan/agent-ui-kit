import type { Render } from "./decision-views.js";
import {
  resolveTypography,
  exportTypography,
  importTypography,
  typographyVariables,
  typographyRanges,
  type TypographyPreset,
  type TypographyMetrics,
  type TypographyPreference,
} from "./typography.js";
export type TypographyEditorProps = {
  preference: TypographyPreference;
  resetLabel?: string;
};
const names: Record<TypographyPreset, string> = {
  chat: "主对话",
  sidebar: "侧边栏",
  coding: "编程",
  data: "数据分析",
  research: "长文阅读",
  floating: "浮动助手",
};
const titles: Record<keyof TypographyMetrics, string> = {
  fontSizeBody: "正文字号",
  lineHeight: "行高",
  paragraphGap: "段落间距",
  rowGap: "消息间距",
  fontSizeCode: "代码字号",
  fontSizeCaption: "辅助字号",
  fontSizeControl: "控件字号",
  headingScale: "标题比例",
  cardPadding: "卡片内边距",
};
const format = (k: keyof TypographyMetrics, n: number) =>
  k === "lineHeight" || k === "headingScale" ? n + " 倍" : n + " px";
function download(json: string) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([json + "\n"], { type: "application/json" }),
  );
  a.href = url;
  a.download = "agent-typography.json";
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
export function renderTypographyEditor<T>(
  h: Render<T>,
  { preference, resetLabel }: TypographyEditorProps,
  feedback: string,
  report: (msg: string) => void,
) {
  const { value, custom, temporary, set } = preference;
  const metrics = resolveTypography(value);
  const update = (next: typeof value | null) => {
    report("");
    set(next);
  };
  function control(key: keyof TypographyMetrics) {
    const [min, max, step] = typographyRanges[key];
    const label = titles[key];
    return h(
      "label",
      { key, class: "auk-type-field" },
      h("span", {}, label),
      h("input", {
        type: "range",
        "aria-label": label,
        min,
        max,
        step,
        value: metrics[key],
        "aria-valuetext": format(key, metrics[key]),
        onInput: (ev: Event) =>
          update({
            ...value,
            [key]: (ev.currentTarget as HTMLInputElement).valueAsNumber,
          }),
      }),
      h("span", {}, format(key, metrics[key])),
    );
  }
  const fields = Object.keys(titles) as (keyof TypographyMetrics)[];
  return h(
    "div",
    { class: "auk-type-editor" },
    h(
      "label",
      { class: "auk-type-preset" },
      h("span", {}, "排版预设"),
      h(
        "select",
        {
          "aria-label": "排版预设",
          value: value.preset,
          onChange: (e: Event) =>
            update({
              preset: (e.currentTarget as HTMLSelectElement)
                .value as TypographyPreset,
            }),
        },
        ...Object.entries(names).map(([id, label]) =>
          h("option", { value: id, key: id }, label),
        ),
      ),
    ),
    ...fields.slice(0, 4).map(control),
    h(
      "details",
      { class: "auk-type-more" },
      h("summary", {}, "更多排版选项"),
      ...fields.slice(4).map(control),
    ),
    h(
      "div",
      { class: "auk-type-preview", style: typographyVariables(value) },
      h("strong", {}, "本周进展"),
      h("p", {}, "已完成 8 项任务，另有 2 项等待确认。"),
      h("p", {}, "输入 ", h("code", {}, "/help"), " 查看所有操作。"),
    ),
    h(
      "div",
      { class: "auk-type-actions" },
      h(
        "button",
        {
          type: "button",
          "aria-disabled": !custom,
          onClick: () => custom && update(null),
        },
        resetLabel ?? "恢复默认",
      ),
      h(
        "button",
        { type: "button", onClick: () => download(exportTypography(value)) },
        "导出",
      ),
      h(
        "label",
        { class: "auk-type-import" },
        "导入",
        h("input", {
          type: "file",
          accept: "application/json,.json",
          "aria-label": "导入排版配置",
          onChange: async (e: Event) => {
            const input = e.currentTarget as HTMLInputElement,
              file = input.files?.[0];
            input.value = "";
            if (!file) return;
            try {
              if (file.size > 4096) throw Error();
              const next = importTypography(await file.text());
              if (!input.isConnected) return;
              set(next);
              report("已导入排版配置");
            } catch {
              if (input.isConnected)
                report("导入失败，请使用有效的排版配置 JSON 文件。");
            }
          },
        }),
      ),
    ),
    h(
      "span",
      { role: "status" },
      temporary ? "当前仅临时生效，浏览器未保存设置。" : feedback,
    ),
  );
}
