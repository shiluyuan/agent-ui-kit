"use client";
import type { ReactNode } from "react";
import type { ContentPart } from "../core/index.js";

export type RenderableContentPart = Exclude<ContentPart, { kind: "text" }>;
export interface ContentPartProps {
  part: RenderableContentPart;
  renderResource?: (part: RenderableContentPart) => ReactNode;
}

/** Safe default for rich message parts. Resource bytes and URLs remain Host-owned. */
export function ContentPartView({ part, renderResource }: ContentPartProps) {
  if (part.kind === "code") {
    return <pre className="auk-content-part" data-kind="code" data-language={part.language}>
      <code>{part.text}</code>
    </pre>;
  }
  return <figure className="auk-content-part" data-kind={part.kind}>
    <figcaption>{part.label}</figcaption>
    {part.mediaType && <small>{part.mediaType}</small>}
    {part.kind === "image" && part.alt && <span className="auk-sr-only">{part.alt}</span>}
    {renderResource?.(part)}
  </figure>;
}
