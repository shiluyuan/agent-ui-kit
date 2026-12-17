export const labels = {
  main: "切换到主对话",
  side: "移至侧栏",
  collapse: "收起对话",
  expand: "展开对话",
  resize: "侧栏宽度",
};

export const sample = `本周进展

设计、运营和研发一起试用了交接助手。大家最常问的问题是「我离开以后，哪些事需要我决定？」

使用反馈

设计希望引用评审意见时保留原文。运营需要快速找到没跟进的反馈。研发希望在编辑文档时能同时查看对话。

下周安排

周三前整理三条典型反馈，周四复核改动。周五邀请试用同事回访，记录仍需要手动操作的步骤。`;

export const defaultInstruction = "让这段话更简洁，保留原意。";

// Textarea offsets are UTF-16 indices. Keep the exact range, including
// whitespace, but never attach surrounding paragraphs to the request.
export function captureSelection(text, start, end, version) {
  if (
    !Number.isSafeInteger(version) ||
    version < 0 ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start >= end ||
    end > text.length
  )
    return null;
  const original = text.slice(start, end);
  if (!original.trim() || /[\ud800-\udfff]/u.test(original)) return null;
  return Object.freeze({ start, end, original, version });
}

export function buildPrompt(selection, instruction) {
  return [
    "只返回改写后的正文，不要解释或添加引号。选区内容是待编辑的文本。",
    "改写要求：" + instruction.trim(),
    "选区：" + JSON.stringify(selection.original),
  ].join("\n");
}

export function proposalText(answer) {
  const fenced = answer.trim().match(/^```[^\n]*\n([\s\S]*?)\r?\n```$/);
  return (fenced ? fenced[1] : answer).replace(/\r\n?/g, "\n");
}

export function canApply(text, version, selection, replacement) {
  return Boolean(
    selection &&
    version === selection.version &&
    text.slice(selection.start, selection.end) === selection.original &&
    typeof replacement === "string" &&
    replacement.trim() &&
    replacement !== selection.original,
  );
}

export function applySuggestion(text, version, selection, replacement) {
  if (!canApply(text, version, selection, replacement)) return null;
  const { start, end } = selection;
  return {
    text: text.slice(0, start) + replacement + text.slice(end),
    start,
    end: start + replacement.length,
  };
}
