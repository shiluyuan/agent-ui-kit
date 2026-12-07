import type { DraftEvent } from "./types.js";

export interface CardSnapshot {
  entityId: string;
  revision: number;
  runId: string | null;
  phase: "draft" | "ready";
}

export interface ModelCardDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  project(
    input: unknown,
    snapshot: CardSnapshot,
  ): DraftEvent<"extension.published">;
}

/** Construct a catalog for one authorized surface and run. */
export function createCardCatalog(definitions: readonly ModelCardDefinition[]) {
  const cards = new Map<string, ModelCardDefinition>();
  for (const definition of definitions) {
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(definition.name) ||
      cards.has(definition.name)
    )
      throw new Error("Invalid or duplicate card name");
    cards.set(definition.name, definition);
  }
  const tools = Array.from(
    cards.values(),
    ({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    }),
  );
  return {
    tools,
    instructions: tools.length
      ? "Use a listed card when it helps answer the user. Otherwise reply in text.\n" +
        tools
          .map(({ name, description, inputSchema }) =>
            JSON.stringify({ name, description, inputSchema }),
          )
          .join("\n")
      : "",
    project(name: string, input: unknown, snapshot: CardSnapshot) {
      const card = cards.get(name);
      if (!card) throw new Error("Card unavailable in this catalog");
      if (
        !snapshot.entityId.trim() ||
        snapshot.entityId.length > 512 ||
        !Number.isSafeInteger(snapshot.revision) ||
        snapshot.revision < 1 ||
        !["draft", "ready"].includes(snapshot.phase)
      )
        throw new Error("Invalid card snapshot");
      return card.project(input, snapshot);
    },
  };
}
