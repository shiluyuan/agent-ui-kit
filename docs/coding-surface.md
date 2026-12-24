# Coding Surface

The coding surface gives agent products a compact, controlled presentation for coding work. It follows the worktree-native flow used by Orca, where a task is scoped to a worktree and the worktree owns its terminal, browser preview, and review context.

The UI Kit owns presentation and callbacks. The host application owns process execution, filesystem access, browser automation, permissions, and persistence.

## Components

- `WorktreePanel` lists isolated worktrees and exposes selection, terminal, and review callbacks.
- `TerminalPanel` renders a streaming terminal transcript with stop, restart, and copy callbacks.
- `BrowserPanel` renders a scoped preview tab with navigation callbacks. `previewUrl` can point at a host-managed preview. The component does not create a browser process.
- `DiffReviewPanel` renders changed files and hunks with approve and request-changes callbacks.

React exports are available from `@shiluyuan/agent-ui-kit/react`. Vue exports are available from `@shiluyuan/agent-ui-kit/vue`. Shared data types and helpers are available from `@shiluyuan/agent-ui-kit/core`.

## Host integration

A host should keep one worktree record per agent task and pass updates into the panel as immutable snapshots. Terminal output can be appended while the session is running. Browser navigation and review actions should be forwarded to the host runtime after permission checks. The panels do not execute commands or accept raw shell input.

The model that runs the coding task remains separate from the harness. A worktree record can show both `agent` and `model`, which lets a product switch model or harness while preserving the session identity and transcript owned by the host.

## Orca references

- [Worktrees](https://docs.orca.build/worktrees)
- [Browser](https://docs.orca.build/browser)
- [Tabs and panes](https://docs.orca.build/tabs)
