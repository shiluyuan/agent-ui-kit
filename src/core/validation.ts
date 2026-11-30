import validate from "./generated/validate.js";
import { ProtocolError, type AgentEvent, type Payload } from "./types.js";

/** Canonical JSON used for duplicate detection. Reject values outside the wire format. */
export function canonical(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (
    typeof value === "object" &&
    value &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value))
  ) {
    const fields = Object.entries(value).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return (
      "{" +
      fields.map(([k, v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") +
      "}"
    );
  }
  throw new ProtocolError("Expected JSON data");
}
export function parseAgentEvent(input: unknown): AgentEvent {
  if (!validate(input))
    throw new ProtocolError("Invalid agent-ui.events/1 frame");
  return input as AgentEvent;
}
export function checkAnswers(
  req: Payload<"interaction.requested">,
  answers: Payload<"interaction.answered">["answers"],
) {
  if (
    Object.keys(answers).some((id) => !req.questions.some((q) => q.id === id))
  )
    throw new ProtocolError("Unknown question");
  for (const q of req.questions) {
    const v = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
    if (v === undefined) {
      if (q.required) throw new ProtocolError("Missing required answer");
      continue;
    }
    const has = (s: string) => q.options?.some((o) => o.id === s);
    if (
      q.kind === "multiple"
        ? !Array.isArray(v) ||
          new Set(v).size !== v.length ||
          !v.every(has) ||
          (q.required && !v.length)
        : typeof v !== "string" ||
          (q.required && !v.trim()) ||
          (q.kind === "single" && !has(v))
    )
      throw new ProtocolError("Invalid answer");
  }
}
