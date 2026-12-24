"use client";
import { useEffect, useState, type ReactNode } from "react";
import {
  diffSummary,
  mergeCodingSurfaceLabels,
  type BrowserTab,
  type CodingSurfaceLabels,
  type DiffFile,
  type TerminalSession,
  type WorktreeItem,
} from "../core/coding-surface.js";

export interface WorktreePanelProps {
  worktrees: readonly WorktreeItem[];
  selectedId?: string;
  labels?: CodingSurfaceLabels;
  onSelect?: (worktree: WorktreeItem) => void;
  onOpenTerminal?: (worktree: WorktreeItem) => void;
  onReview?: (worktree: WorktreeItem) => void;
}
export function WorktreePanel({ worktrees, selectedId, labels: input, onSelect, onOpenTerminal, onReview }: WorktreePanelProps) {
  const labels = mergeCodingSurfaceLabels(input);
  return <section className="auk-coding-surface auk-worktree-panel" aria-label={labels.worktrees}>
    <header className="auk-coding-header"><strong>{labels.worktrees}</strong><span>{worktrees.length}</span></header>
    {worktrees.length ? <ul className="auk-worktree-list">
      {worktrees.map((worktree) => <li key={worktree.id} data-status={worktree.status} data-selected={worktree.id === selectedId || undefined}>
        <button type="button" className="auk-worktree-select" onClick={() => onSelect?.(worktree)} aria-pressed={worktree.id === selectedId}>
          <span className="auk-coding-status" aria-hidden="true" />
          <span className="auk-worktree-main"><strong>{worktree.name}</strong><small>{worktree.branch ?? worktree.path}</small>
            {(worktree.agent || worktree.model) && <small>{[worktree.agent, worktree.model].filter(Boolean).join(" · ")}</small>}
          </span>
          {worktree.dirty && <span className="auk-worktree-dirty" title="Uncommitted changes">●</span>}
          {worktree.pinned && <span aria-label="Pinned">★</span>}
        </button>
        <div className="auk-worktree-actions">
          {onOpenTerminal && <button type="button" onClick={() => onOpenTerminal(worktree)}>{labels.terminal}</button>}
          {onReview && <button type="button" onClick={() => onReview(worktree)}>{labels.review}</button>}
        </div>
        {worktree.error && <small className="auk-coding-error" role="alert">{worktree.error}</small>}
      </li>)}
    </ul> : <p className="auk-coding-empty">{labels.empty}</p>}
  </section>;
}

export interface TerminalPanelProps {
  session: TerminalSession;
  labels?: CodingSurfaceLabels;
  onStop?: (session: TerminalSession) => void;
  onRestart?: (session: TerminalSession) => void;
  onCopy?: (session: TerminalSession) => void;
}
export function TerminalPanel({ session, labels: input, onStop, onRestart, onCopy }: TerminalPanelProps) {
  const labels = mergeCodingSurfaceLabels(input);
  const running = session.status === "running" || session.status === "starting";
  return <section className="auk-coding-surface auk-terminal-panel" aria-label={session.title}>
    <header className="auk-coding-header"><div><strong>{session.title}</strong>{session.cwd && <small>{session.cwd}</small>}</div>
      <span data-status={session.status}>{session.status}</span>
      <div className="auk-coding-actions">
        {running && onStop && <button type="button" onClick={() => onStop(session)}>{labels.stop}</button>}
        {!running && onRestart && <button type="button" onClick={() => onRestart(session)}>{labels.restart}</button>}
        {onCopy && <button type="button" onClick={() => onCopy(session)}>Copy</button>}
      </div>
    </header>
    {session.command && <div className="auk-terminal-command"><span>$</span> {session.command}</div>}
    <pre className="auk-terminal-output" aria-live={running ? "polite" : undefined}>{session.output || labels.empty}</pre>
    {session.exitCode !== undefined && <footer>exit {session.exitCode}</footer>}
  </section>;
}

export interface BrowserPanelProps {
  tab: BrowserTab;
  labels?: CodingSurfaceLabels;
  renderFallback?: (tab: BrowserTab) => ReactNode;
  onNavigate?: (url: string, tab: BrowserTab) => void;
  onBack?: (tab: BrowserTab) => void;
  onForward?: (tab: BrowserTab) => void;
  onReload?: (tab: BrowserTab) => void;
  onOpenExternal?: (tab: BrowserTab) => void;
}
export function BrowserPanel({ tab, labels: input, renderFallback, onNavigate, onBack, onForward, onReload, onOpenExternal }: BrowserPanelProps) {
  const labels = mergeCodingSurfaceLabels(input);
  const [address, setAddress] = useState(tab.url);
  useEffect(() => setAddress(tab.url), [tab.url]);
  const src = tab.previewUrl ?? (tab.embed ? tab.url : undefined);
  return <section className="auk-coding-surface auk-browser-panel" aria-label={tab.title || labels.browser}>
    <header className="auk-browser-toolbar">
      <button type="button" disabled={!tab.canGoBack} onClick={() => onBack?.(tab)} aria-label={labels.back}>‹</button>
      <button type="button" disabled={!tab.canGoForward} onClick={() => onForward?.(tab)} aria-label={labels.forward}>›</button>
      <button type="button" onClick={() => onReload?.(tab)} aria-label={labels.reload}>↻</button>
      <form onSubmit={(event) => { event.preventDefault(); onNavigate?.(address, tab); }}>
        <input value={address} onChange={(event) => setAddress(event.target.value)} aria-label="Address" />
      </form>
      {onOpenExternal && <button type="button" onClick={() => onOpenExternal(tab)}>{labels.external}</button>}
    </header>
    <div className="auk-browser-content" data-status={tab.status}>
      {src ? <iframe title={tab.title || labels.browser} src={src} sandbox="allow-forms allow-modals allow-popups allow-presentation allow-scripts" />
        : renderFallback?.(tab) ?? <div className="auk-browser-placeholder"><strong>{tab.title || labels.browser}</strong><span>{tab.url}</span>{tab.error && <small role="alert">{tab.error}</small>}</div>}
    </div>
  </section>;
}

export interface DiffReviewPanelProps {
  files: readonly DiffFile[];
  selectedFileId?: string;
  labels?: CodingSurfaceLabels;
  onSelectFile?: (file: DiffFile) => void;
  onDecision?: (decision: "approve" | "request-changes", file?: DiffFile) => void;
}
export function DiffReviewPanel({ files, selectedFileId, labels: input, onSelectFile, onDecision }: DiffReviewPanelProps) {
  const labels = mergeCodingSurfaceLabels(input);
  const [localSelected, setLocalSelected] = useState(selectedFileId ?? files[0]?.id);
  useEffect(() => setLocalSelected(selectedFileId ?? files[0]?.id), [selectedFileId, files]);
  const selected = files.find((file) => file.id === (selectedFileId ?? localSelected));
  return <section className="auk-coding-surface auk-diff-panel" aria-label={labels.diff}>
    <header className="auk-coding-header"><strong>{labels.diff}</strong><span>{files.length} files</span>
      {onDecision && <div className="auk-coding-actions"><button type="button" onClick={() => onDecision("request-changes", selected)}>{labels.requestChanges}</button><button type="button" onClick={() => onDecision("approve", selected)}>{labels.approve}</button></div>}
    </header>
    <div className="auk-diff-layout">
      <nav className="auk-diff-files" aria-label="Changed files">
        {files.map((file) => <button key={file.id} type="button" data-status={file.status} aria-pressed={file.id === selected?.id} onClick={() => { setLocalSelected(file.id); onSelectFile?.(file); }}>
          <span>{file.path}</span><small>{diffSummary(file)}</small>
        </button>)}
        {!files.length && <p className="auk-coding-empty">{labels.empty}</p>}
      </nav>
      <div className="auk-diff-content">
        {selected ? <>
          <header><strong>{selected.path}</strong><small>{diffSummary(selected)}</small></header>
          {selected.hunks.map((hunk) => <section className="auk-diff-hunk" key={hunk.id}><h3>{hunk.header}</h3><pre>{hunk.lines.map((line, index) => <span key={index} data-line-kind={line.kind}><b>{line.kind === "add" ? "+" : line.kind === "remove" ? "-" : " "}</b>{line.text}{"\n"}</span>)}</pre></section>)}
        </> : <p className="auk-coding-empty">{labels.empty}</p>}
      </div>
    </div>
  </section>;
}
