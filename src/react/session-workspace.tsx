"use client";
import { createTurnDisplay, type TurnHistoryProps } from "../core/conversations/turn-display.js";
import { mountTurnResult, type ResultActions } from "../core/conversations/turn-result.js";
import type { ResultPreview } from "../core/conversations/window.js";
import type { AgentDesign } from "../core/agent-design.js";
export type { TurnHistoryProps, TurnHistoryOptions } from "../core/conversations/turn-display.js";
import {
  createElement,
  useMemo,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import type { Render } from "../core/decision-views.js";
import type {
  ConversationWorkspace,
  ConversationWorkspaceProps,
  ConversationWorkspaceView,
} from "../core/conversations/workspace.js";
import {
  renderComposer,
  renderHistory,
  renderQuestions,
  renderSessions,
  renderShare,
} from "../core/conversations/render.js";

export type { ConversationWorkspaceProps } from "../core/conversations/workspace.js";
export function useConversationWorkspace(workspace: ConversationWorkspace) {
  return useSyncExternalStore(workspace.subscribe, workspace.getSnapshot, workspace.getSnapshot);
}
const element: Render<ReactElement> = (tag, { class: className, ...attrs }, ...children) => {
  if (attrs.onInput && "value" in attrs) {
    attrs.onChange = attrs.onInput;
    delete attrs.onInput;
  }
  return createElement(tag, { className, ...attrs }, ...children);
};
function component(
  render: (
    h: Render<ReactElement>,
    workspace: ConversationWorkspace,
    view: ConversationWorkspaceView,
  ) => ReactElement,
) {
  return function WorkspacePart({ workspace }: ConversationWorkspaceProps) {
    const view = useConversationWorkspace(workspace);
    return render(element, workspace, view);
  };
}
export const SessionNavigator = component(renderSessions);
export const QuestionNavigator = component(renderQuestions);
export const WorkspaceComposer = component(renderComposer);

function FilePreview({
  preview,
  design,
  actions,
}: {
  preview: ResultPreview;
  design: AgentDesign;
  actions?: ResultActions;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pane = useRef<ReturnType<typeof mountTurnResult> | undefined>(undefined);
  useEffect(() => {
    const controller = mountTurnResult(root.current!, preview, actions);
    pane.current = controller;
    return () => {
      controller.dispose();
      pane.current = undefined;
    };
  }, [preview, actions]);
  useEffect(() => pane.current?.update(design), [preview, actions, design]);
  return <div ref={root} />;
}
export function TurnHistory({ workspace, options }: TurnHistoryProps) {
  const display = useMemo(() => createTurnDisplay(workspace, options), [workspace, options]);
  useEffect(() => display.connect(), [display]);
  const view = useConversationWorkspace(workspace);
  const { design } = useSyncExternalStore(
    display.subscribe,
    display.getSnapshot,
    display.getSnapshot,
  );
  return renderHistory(element, workspace, view, display, (preview) => (
    <FilePreview preview={preview} design={design} actions={options?.results} />
  ));
}
export const AnswerSharePreview = component(renderShare);
