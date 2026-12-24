export type CodingStatus =
  | "idle"
  | "starting"
  | "running"
  | "waiting"
  | "succeeded"
  | "failed"
  | "stopped";

export interface WorktreeItem {
  id: string;
  name: string;
  path: string;
  branch?: string;
  baseRef?: string;
  status: CodingStatus;
  agent?: string;
  harness?: string;
  model?: string;
  dirty?: boolean;
  ahead?: number;
  behind?: number;
  pinned?: boolean;
  updatedAt?: string;
  error?: string;
}

export interface TerminalSession {
  id: string;
  title: string;
  cwd?: string;
  command?: string;
  output: string;
  status: CodingStatus;
  exitCode?: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  status: "idle" | "loading" | "ready" | "failed";
  previewUrl?: string;
  embed?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  error?: string;
}

export type DiffLineKind = "context" | "add" | "remove";
export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}
export interface DiffHunk {
  id: string;
  header: string;
  lines: readonly DiffLine[];
}
export interface DiffFile {
  id: string;
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions?: number;
  deletions?: number;
  hunks: readonly DiffHunk[];
}

export interface CodingSurfaceLabels {
  worktrees?: string;
  terminal?: string;
  browser?: string;
  diff?: string;
  review?: string;
  open?: string;
  stop?: string;
  restart?: string;
  reload?: string;
  back?: string;
  forward?: string;
  external?: string;
  approve?: string;
  requestChanges?: string;
  empty?: string;
}

export const codingSurfaceLabels: Required<CodingSurfaceLabels> = {
  worktrees: "Worktrees",
  terminal: "Terminal",
  browser: "Browser",
  diff: "Diff",
  review: "Review",
  open: "Open",
  stop: "Stop",
  restart: "Restart",
  reload: "Reload",
  back: "Back",
  forward: "Forward",
  external: "Open externally",
  approve: "Approve",
  requestChanges: "Request changes",
  empty: "Nothing to show",
};

export function mergeCodingSurfaceLabels(labels?: CodingSurfaceLabels) {
  return { ...codingSurfaceLabels, ...labels };
}

export function diffSummary(file: DiffFile) {
  return `${file.additions ?? 0} additions, ${file.deletions ?? 0} deletions`;
}
