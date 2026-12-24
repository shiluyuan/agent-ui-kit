"use client";
import { useState, useSyncExternalStore } from "react";
import type { PromptInjectionController } from "../core/prompt-injection.js";
export interface PromptInjectionProps {
  controller: PromptInjectionController;
  disabled?: boolean;
  labels?: Partial<{ title: string; placeholder: string; submit: string; submitting: string; accepted: string; unconfirmed: string; error: string }>;
}
const defaults = { title: "Add to current prompt", placeholder: "Tell the agent something to consider…", submit: "Insert now", submitting: "Sending to the current prompt…", accepted: "Added to the current prompt", unconfirmed: "Delivery is unconfirmed. Check status before retrying.", error: "Could not add to the current prompt" };
export function PromptInjection({ controller, disabled = false, labels }: PromptInjectionProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [text, setText] = useState("");
  const copy = { ...defaults, ...labels };
  const locked = disabled || state.status === "submitting" || state.status === "unconfirmed";
  return <section className="auk-prompt-injection" data-status={state.status} aria-label={copy.title}>
    <label><span>{copy.title}</span><textarea value={text} disabled={locked} placeholder={copy.placeholder} onChange={(event) => setText(event.currentTarget.value)} /></label>
    <div className="auk-prompt-injection-actions"><button type="button" className="auk-primary" disabled={locked || !text.trim()} onClick={() => { if (controller.submit(text)) setText(""); }}>{copy.submit}</button><small role="status">{state.status === "submitting" ? copy.submitting : state.status === "accepted" ? copy.accepted : state.status === "unconfirmed" ? copy.unconfirmed : state.status === "error" ? state.error || copy.error : ""}</small></div>
  </section>;
}
