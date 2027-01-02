"use client";
import {
  createContext,
  useContext,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import {
  typographyVariables,
  type TypographyInput,
} from "../core/typography.js";
import { themeVariables, type ThemeTokens } from "../core/theme.js";
export type { ThemeTokens } from "../core/theme.js";
import {
  resolveDisplay,
  type PresentationOptions,
} from "../core/presentation.js";
export type {
  Display,
  Detail,
  PresentationPreset,
} from "../core/presentation.js";
import { resolveAppearance, type Appearance } from "../core/appearance.js";
export type { Appearance } from "../core/appearance.js";
import { promptDeliveryMessage } from "../core/prompt-injection.js";
import { diagnosticLabels } from "../core/run-messages.js";
import type { AgentUIProfile } from "../core/profile-system.js";
const en = {
  ...diagnosticLabels.en,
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
  loginRequired: "Sign in to resume this conversation.",
  forbidden: "You do not have access to this conversation.",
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
  interrupted: "The run was interrupted.",
  inputReceipt: "Additional input",
  promptReceipt: "Prompt update",
  deferred: promptDeliveryMessage("deferred", "en"),
  applied: promptDeliveryMessage("applied", "en"),
  accepted: "Accepted by the agent",
  rejected: "Rejected by the agent",
  unconfirmed: "Delivery unconfirmed",
  agents: "Agent runs",
  unknown: "Result unknown",
  user: "You",
  assistant: "Assistant",
  system: "System",
  processSteps: "Process steps",
  plan: "Plan",
  tasks: "Tasks",
  usage: "Usage",
  retry: "Try again",
  readOnly: "Read only",
};
type ResolvedLabels = typeof en & { succeeded?: string };
type AddedLabels = Exclude<keyof typeof diagnosticLabels.en,
  "authFailed" | "rateLimited" | "bindingTimeout" | "slowStorage" | "deadline"> |
  "promptReceipt" | "deferred" | "applied";
export type Labels = Omit<ResolvedLabels, AddedLabels> & Partial<Pick<ResolvedLabels, AddedLabels>>;
export const zhCN: Labels = {
  ...diagnosticLabels.zh,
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
  loginRequired: "请重新登录以继续此会话。",
  forbidden: "当前账号没有此会话的访问权限。",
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
  succeeded: "已完成",
  failed: "本次运行失败。",
  ended: "已结束，结果未确认",
  interrupted: "本次运行已中断。",
  inputReceipt: "追加输入",
  promptReceipt: "提示补充",
  deferred: promptDeliveryMessage("deferred"),
  applied: promptDeliveryMessage("applied"),
  accepted: "引擎已接收",
  rejected: "引擎已拒绝",
  unconfirmed: "交付未确认",
  agents: "Agent 执行",
  unknown: "结果未知",
  user: "你",
  assistant: "助手",
  system: "系统",
  processSteps: "执行步骤",
  plan: "计划",
  tasks: "任务",
  usage: "用量",
  retry: "重试",
  readOnly: "只读",
};
const Settings = createContext({
  appearance: resolveAppearance(),
  display: resolveDisplay(),
  labels: en as ResolvedLabels,
  nested: false,
});
export const useSettings = () => useContext(Settings);
export function AgentUI({
  theme,
  appearance,
  density,
  typography,
  tokens,
  preset,
  profile,
  display,
  labels,
  children,
  className = "",
  style,
  ...rest
}: HTMLAttributes<HTMLDivElement> &
  PresentationOptions & {
    appearance?: Partial<Appearance>;
    theme?: "light" | "dark" | "auto";
    density?: "compact" | "comfortable";
    typography?: TypographyInput;
    tokens?: ThemeTokens;
    /** Optional product configuration. Explicit props override profile defaults. */
    profile?: AgentUIProfile;
    labels?: Partial<Labels>;
    children?: ReactNode;
  }) {
  const parent = useSettings();
  const profileUi = profile?.ui;
  const resolvedTypography = typography ?? profileUi?.typography;
  const resolvedTokens = { ...profileUi?.tokens, ...tokens };
  const resolvedAppearance = resolveAppearance(
    { ...profileUi?.appearance, ...appearance },
    parent.appearance,
  );
  const resolvedDisplay = resolveDisplay(
    {
      preset: preset ?? profileUi?.preset,
      display: { ...profileUi?.display, ...display },
    },
    parent.display,
  );
  const variables = resolvedTypography
    ? typographyVariables(resolvedTypography, resolvedTokens)
    : themeVariables(resolvedTokens);
  return (
    <Settings.Provider
      value={{
        appearance: resolvedAppearance,
        display: resolvedDisplay,
        labels: { ...parent.labels, ...labels },
        nested: true,
      }}
    >
      <div
        {...rest}
        className={"auk " + className}
        data-root={parent.nested ? undefined : ""}
        data-theme={theme ?? (parent.nested ? undefined : "auto")}
        data-typography={
          resolvedTypography
            ? typeof resolvedTypography === "string"
              ? resolvedTypography
              : resolvedTypography.preset
            : undefined
        }
        data-density={density ?? profileUi?.density ?? (parent.nested ? undefined : "compact")}
        style={{ ...style, ...variables } as CSSProperties}
      >
        {children}
      </div>
    </Settings.Provider>
  );
}
