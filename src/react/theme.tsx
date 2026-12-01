"use client";
import {
  createContext,
  useContext,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
const tokenMap = {
  fontFamily: "font",
  fontFamilyMono: "mono",
  fontSizeBody: "text-body",
  fontSizeControl: "text-control",
  fontSizeCaption: "text-caption",
  fontSizeCode: "text-code",
  lineHeight: "leading",
  headingScale: "heading-scale",
  textColor: "fg",
  mutedColor: "muted",
  backgroundColor: "bg",
  surfaceColor: "surface",
  accentColor: "accent",
  onAccentColor: "on-accent",
  focusColor: "focus",
  borderColor: "border",
  inputBorderColor: "input-border",
  successColor: "success",
  warningColor: "warning",
  dangerColor: "danger",
  borderRadius: "radius",
  cardRadius: "card-radius",
  spaceUnit: "space",
  rowGap: "row-gap",
  cardPadding: "card-padding",
  controlHeight: "control-height",
  contentMaxWidth: "content-max-width",
} as const;
export type ThemeTokens = Partial<
  Record<keyof typeof tokenMap, string | number>
>;
export type Detail = "hidden" | "summary" | "detailed";
export interface Display {
  tools: Detail;
  reasoning: "hidden" | "collapsed" | "expanded";
  interactions: "inline" | "host";
  approvals: "inline" | "host";
  activities: Detail;
  tasks: Detail;
  subagents: Detail;
  diffs?: Detail;
  terminal?: Detail;
  inputReceipts?: "summary" | "hidden";
  artifacts: "hidden" | "link" | "card";
  usage: Detail;
}
const defaults: Display = {
  tools: "summary",
  reasoning: "collapsed",
  interactions: "inline",
  approvals: "inline",
  activities: "summary",
  tasks: "summary",
  subagents: "summary",
  diffs: "hidden",
  terminal: "hidden",
  inputReceipts: "hidden",
  artifacts: "card",
  usage: "hidden",
};
const en = {
  model: "Model",
  mode: "Mode",
  send: "Send",
  stop: "Stop",
  answer: "Submit answer",
  approve: "Permission",
  ask: "Question",
  input: "Message",
  output: "Output",
  pending: "Awaiting confirmation",
  offline: "Disconnected · reconnecting",
  connecting: "Connecting",
  summary: "Public summary",
  artifact: "Open artifact",
  empty: "No messages yet",
  earlier: "Show earlier entries",
  filesChanged: "File changes",
  terminal: "Command output",
  before: "Before",
  after: "After",
  truncated: "Output truncated",
  attach: "Attach context",
  removeAttachment: "Remove attachment",
  openTask: "Open task",
  steer: "Send to current turn",
  failed: "The run failed.",
  ended: "Ended · outcome unknown",
  slowStorage: "The host did not confirm the event stream in time.",
  interrupted: "The run was interrupted.",
  authFailed:
    "The model provider rejected this request. Check the credential and its route permissions.",
  rateLimited: "The model provider rate limit was reached.",
  deadline: "The run exceeded its time limit.",
  inputReceipt: "Additional input",
  accepted: "Accepted by the agent",
  rejected: "Rejected by the agent",
  unconfirmed: "Delivery unconfirmed",
  agents: "Agent runs",
  unknown: "Result unknown",
  user: "You",
  assistant: "Assistant",
  system: "System",
  plan: "Plan",
  tasks: "Tasks",
  usage: "Usage",
  retry: "Try again",
  readOnly: "Read only",
};
export type Labels = typeof en;
export const zhCN: Labels = {
  model: "模型",
  mode: "模式",
  send: "发送",
  stop: "停止",
  answer: "提交回答",
  approve: "权限请求",
  ask: "需要补充信息",
  input: "消息",
  output: "执行结果",
  pending: "已提交，等待确认",
  offline: "连接已断开，正在重连",
  connecting: "正在连接",
  summary: "公开摘要",
  artifact: "打开产物",
  empty: "暂无消息",
  earlier: "显示更早的记录",
  filesChanged: "文件变更",
  terminal: "命令输出",
  before: "变更前",
  after: "变更后",
  truncated: "内容已截断",
  attach: "添加上下文",
  removeAttachment: "移除附件",
  openTask: "打开任务",
  steer: "追加到当前轮",
  failed: "本次运行失败。",
  ended: "已结束，结果未确认",
  slowStorage: "宿主未及时确认事件写入，本次运行已中断。",
  interrupted: "本次运行已中断。",
  authFailed: "模型服务拒绝了请求，请检查凭据及接口权限。",
  rateLimited: "模型服务已达到限流阈值。",
  deadline: "本次运行超过了时间限制。",
  inputReceipt: "追加输入",
  accepted: "引擎已接收",
  rejected: "引擎已拒绝",
  unconfirmed: "交付未确认",
  agents: "Agent 执行",
  unknown: "结果未知",
  user: "你",
  assistant: "助手",
  system: "系统",
  plan: "计划",
  tasks: "任务",
  usage: "用量",
  retry: "重试",
  readOnly: "只读",
};
const Settings = createContext({
  display: defaults,
  labels: en,
  nested: false,
});
export const useSettings = () => useContext(Settings);
export function AgentUI({
  theme,
  density,
  tokens,
  display,
  labels,
  children,
  className = "",
  style,
  ...rest
}: HTMLAttributes<HTMLDivElement> & {
  theme?: "light" | "dark" | "auto";
  density?: "compact" | "comfortable";
  tokens?: ThemeTokens;
  display?: Partial<Display>;
  labels?: Partial<Labels>;
  children?: ReactNode;
}) {
  const parent = useSettings();
  const variables: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(tokens ?? {})) {
    if (!Object.hasOwn(tokenMap, name))
      throw new Error("Unknown Agent UI token: " + name);
    const unitless = name === "lineHeight" || name === "headingScale";
    variables["--auk-" + tokenMap[name as keyof ThemeTokens]] =
      typeof value === "number" && !unitless ? String(value) + "px" : value;
  }
  return (
    <Settings.Provider
      value={{
        display: { ...parent.display, ...display },
        labels: { ...parent.labels, ...labels },
        nested: true,
      }}
    >
      <div
        {...rest}
        className={"auk " + className}
        data-root={parent.nested ? undefined : ""}
        data-theme={theme ?? (parent.nested ? undefined : "auto")}
        data-density={density ?? (parent.nested ? undefined : "compact")}
        style={{ ...style, ...variables } as CSSProperties}
      >
        {children}
      </div>
    </Settings.Provider>
  );
}
