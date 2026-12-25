import { createAgentDesign } from "@shiluyuan/agent-ui-kit/core";
export const personas = [
  {
    name: "小蓝",
    role: "数据分析师",
    tag: "渠道投放与经营分析",
    prompt: "帮我复盘上周的渠道投放，哪个渠道最值得加预算？整理成一份简报。",
  },
  {
    name: "橘子",
    role: "文案策划",
    tag: "品牌故事与社媒文案",
    prompt: "给一家刚开业的社区咖啡店写三句开业文案。",
  },
  {
    name: "Nova",
    role: "产品经理",
    tag: "需求梳理与产品设计",
    prompt: "帮我整理一份新用户访谈提纲。",
  },
  {
    name: "芽芽",
    role: "研究助手",
    tag: "资料整理与观点提炼",
    prompt: "帮我设计一个新产品定价调研方案。",
  },
  {
    name: "桃桃",
    role: "设计伙伴",
    tag: "视觉灵感与交互建议",
    prompt: "构思三个让聊天机器人更有亲和力的细节。",
  },
  {
    name: "Pico",
    role: "开发助手",
    tag: "代码审阅与调试",
    prompt: "帮我解释一下 Rust 的所有权机制。",
  },
];
export const followUp = "如果多给 2 万元，怎么分给前两个渠道？";
export const model = __REPLAY__?.model || "DeepSeek V4.1 Flash";
export const themes = {
  day: {
    textColor: "#202536",
    mutedColor: "#70798d",
    accentColor: "#385df6",
    backgroundColor: "#ffffff",
    surfaceColor: "#f5f7fb",
    borderColor: "#e6e9f0",
  },
  night: {
    textColor: "#edf0f8",
    mutedColor: "#a4adc2",
    accentColor: "#92aaff",
    backgroundColor: "#191b22",
    surfaceColor: "#111319",
    borderColor: "#30343f",
  },
};
export function styleFor({ theme, size, fold, spacing }) {
  return createAgentDesign("workbench", {
    metrics: { fontSizeBody: size, lineHeight: spacing, paragraphGap: 8, processSize: 12.5 },
    colors: themes[theme],
    behavior: {
      collapseOnComplete: fold,
      expandWhileRunning: true,
      showDuration: true,
      showToolCount: true,
    },
  });
}
export const defaults = { theme: "day", size: 14, fold: true, spacing: 1.7 };
export function loadPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem("agent-demo.style.v1"));
    if (value && Object.hasOwn(themes, value.theme)) {
      styleFor(value);
      return value;
    }
  } catch {}
  return defaults;
}
export function saveFile(file, text, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  const a = document.createElement("a");
  a.download = file;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
