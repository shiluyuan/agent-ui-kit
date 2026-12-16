"use client";
import type { ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { Entry } from "../core/index.js";
import { parseMarkdown } from "../dom/markdown.js";
import { useSettings } from "./theme.js";

type MessageEntry = Extract<Entry, { kind: "message" }>;

export interface MessageProps {
  entry: MessageEntry;
  label?: string;
  avatar?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  renderResource?: (part: {
    kind: "attachment" | "citation"; label: string; resourceId: string;
  }) => ReactNode;
}

export function Message({ entry, label, avatar, actions, children, renderResource }: MessageProps) {
  const { appearance, labels } = useSettings();
  return (
    <article className={"auk-message auk-" + entry.role} data-phase={entry.phase}
      data-variant={appearance.messages}>
      <header>{avatar}{label ?? labels[entry.role]}</header>
      {children === undefined ? (
        toJsxRuntime(parseMarkdown(entry.text, ["irc:", "ircs:", "xmpp:"]), { Fragment, jsx, jsxs })
      ) : children}
      {entry.parts?.filter((part) => part.kind !== "text").map((part, i) => (
        <span className="auk-resource" key={i}>{renderResource?.(part) ?? part.label}</span>
      ))}
      {actions != null && <div className="auk-options">{actions}</div>}
    </article>
  );
}
