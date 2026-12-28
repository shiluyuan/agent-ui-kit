"use client";
import { useState, useSyncExternalStore } from "react";
import {
  promptInjectionLabels, promptInjectionMessage, type PromptInjectionController,
} from "../core/prompt-injection.js";

export interface PromptInjectionProps {
  controller: PromptInjectionController;
  disabled?: boolean;
  labels?: Partial<typeof promptInjectionLabels>;
}

export function PromptInjection({ controller, disabled = false, labels }: PromptInjectionProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [draft, setDraft] = useState({ controller, text: "" });
  // A reused form must not offer a draft from a different conversation.
  if (draft.controller !== controller) setDraft({ controller, text: "" });
  const text = draft.controller === controller ? draft.text : "";
  const copy = { ...promptInjectionLabels, ...labels };
  const locked = disabled || !!state.pending || !!state.closed;
  return <section className="auk-prompt-injection" data-status={state.status} aria-label={copy.title}>
    <label>
      <span>{copy.title}</span>
      <textarea value={text} disabled={locked} placeholder={copy.placeholder}
        onChange={(event) => setDraft({ controller, text: event.currentTarget.value })} />
    </label>
    <div className="auk-prompt-injection-actions">
      <button type="button" className="auk-primary" disabled={locked || !text.trim()}
        onClick={() => { if (controller.submit(text)) setDraft({ controller, text: "" }); }}>
        {copy.submit}
      </button>
      <small role="status">{promptInjectionMessage(state, copy)}</small>
    </div>
  </section>;
}
