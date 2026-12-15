import type { ConversationState, Run } from "./types.js";

export interface RunBranch {
  run: Run;
  children: RunBranch[];
}

/** One pass to index, one to attach. Preserve arrival order, even for late parents. */
export function buildRunForest(state: ConversationState): RunBranch[] {
  const index = new Map<string, RunBranch>();
  const roots: RunBranch[] = [];
  for (const run of state.runs.values()) index.set(run.id, { run, children: [] });
  for (const branch of index.values()) {
    const parent = branch.run.meta.parentRunId;
    (parent ? index.get(parent)?.children ?? roots : roots).push(branch);
  }
  return roots;
}
