"use client";
import {
  createElement,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import {
  subscribeTypography,
  typographyRevision,
  typographyPreference,
  type TypographyInput,
} from "../core/typography.js";
import {
  renderTypographyEditor,
  type TypographyEditorProps,
} from "../core/typography-editor.js";
export type { TypographyEditorProps } from "../core/typography-editor.js";
export function useTypography(
  scope: string,
  fallback: TypographyInput = "chat",
) {
  useSyncExternalStore(subscribeTypography, typographyRevision, () => 0);
  return typographyPreference(scope, fallback);
}
export function TypographyEditor(props: TypographyEditorProps) {
  const [message, report] = useState("");
  return renderTypographyEditor<ReactElement>(
    (tag, { class: className, onInput, ...attrs }, ...children) =>
      createElement(
        tag,
        { className, ...attrs, ...(onInput ? { onChange: onInput } : {}) },
        ...children,
      ),
    props,
    message,
    report,
  );
}
