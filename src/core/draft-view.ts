import type { DraftSyncStatus } from "./draft-protocol.js";

const labels = {
  idle: "等待同步",
  loading: "正在核对草稿",
  dirty: "草稿待同步",
  saving: "正在同步草稿",
  synced: "草稿已同步",
  offline: "离线，等待连接",
  conflict: "另一端已更新",
  denied: "无法访问云端草稿",
  error: "草稿未同步",
  review: "核对差异",
  retry: "重试",
};

export interface DraftSyncIndicatorProps {
  status: DraftSyncStatus;
  labels?: Partial<Record<keyof typeof labels, string>>;
  onReview?: () => void;
  onRetry?: () => void;
}

/** A read-only status view. No draft values, request identifiers or authorization tokens. */
export function draftSyncView({ status, labels: overrides, onReview, onRetry }: DraftSyncIndicatorProps) {
  const t = { ...labels, ...overrides };
  const action = status === "conflict" && onReview
    ? { label: t.review, run: onReview }
    : status === "error" && onRetry
      ? { label: t.retry, run: onRetry }
      : undefined;
  return { message: t[status], action };
}
