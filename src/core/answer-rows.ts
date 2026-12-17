import type { Interaction } from "./types.js";

// Keep the host's question order. Raw form keys and option IDs are transport
// details, never markup or user-facing answers.
export function answerRows({ request, answers }: Interaction) {
  return request.questions.map(({ id, prompt, options, kind }) => {
    const value =
      answers && Object.hasOwn(answers, id) ? answers[id] : undefined;
    const values = typeof value === "string" ? [value] : (value ?? []);
    const labels = values.map((v) =>
      kind === "text" ? v : options?.find((item) => item.id === v)?.label,
    );
    return { id, prompt, answer: labels.filter(Boolean).join(" · ") || "—" };
  });
}
