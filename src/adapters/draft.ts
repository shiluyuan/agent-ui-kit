import { parseAgentEvent, type DraftEvent } from "../core/index.js";

export function validatedDraft(
  runId: string | null,
  type: string,
  data: unknown,
): DraftEvent {
  const e = parseAgentEvent({
    version: 1,
    id: "draft",
    sequence: 1,
    sessionId: "draft",
    runId,
    createdAt: "2000-01-01T00:00:00Z",
    type,
    data,
  });
  return { type: e.type, data: e.data, runId: e.runId } as DraftEvent;
}
