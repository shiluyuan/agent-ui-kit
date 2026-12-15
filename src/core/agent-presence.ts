import type { Payload, RunStatus } from "./types.js";

export type AgentPresenceStatus =
  | "idle"
  | "thinking"
  | "speaking"
  | "working"
  | "waiting_input"
  | "waiting_approval"
  | "completed"
  | "failed";

export interface AgentPresence {
  status: AgentPresenceStatus;
  thinking: boolean;
  speaking: boolean;
  working: boolean;
  waiting: boolean;
  waitingInput: boolean;
  waitingApproval: boolean;
  completed: boolean;
  failed: boolean;
  /** Active jobs, including waits. Chat replies do not count as jobs. */
  activeCount: number;
}

export const agentPresenceLabels: Readonly<Record<AgentPresenceStatus, string>> = {
  idle: "Idle",
  thinking: "Thinking",
  speaking: "Speaking",
  working: "Working",
  waiting_input: "Waiting for input",
  waiting_approval: "Waiting for approval",
  completed: "Completed",
  failed: "Failed",
};

export interface AgentPresenceProps {
  presence: AgentPresence;
  labels?: Partial<typeof agentPresenceLabels>;
  /** Opt into polite announcements, typically only for the focused agent. */
  announce?: boolean;
}

export interface AgentPresenceTarget {
  botId: string | null;
  conversationId: string;
}

export interface AgentPresenceJob extends AgentPresenceTarget {
  status: RunStatus | Payload<"task.linked">["status"];
}

/** Current rows, one per job or reply. Omit conversationId to aggregate across conversations. */
export interface AgentPresenceSnapshot {
  conversationId?: string | null;
  jobs?: readonly AgentPresenceJob[] | null;
  pending?: readonly AgentPresenceTarget[] | null;
  streaming?: readonly AgentPresenceTarget[] | null;
  /** Set false for snapshots containing historical successes and failures. */
  includeTerminal?: boolean;
}

function idle(): AgentPresence {
  return {
    status: "idle",
    thinking: false,
    speaking: false,
    working: false,
    waiting: false,
    waitingInput: false,
    waitingApproval: false,
    completed: false,
    failed: false,
    activeCount: 0,
  };
}

// A terminal row never clears another reply or job, regardless of input order.
function collect(
  { conversationId, jobs, pending, streaming, includeTerminal = true }: AgentPresenceSnapshot,
  lookup: (botId: string) => AgentPresence | undefined,
) {
  function match(row: AgentPresenceTarget) {
    if (!row.botId || (conversationId != null && row.conversationId !== conversationId))
      return;
    return lookup(row.botId);
  }
  if (pending) for (const row of pending) {
    const agent = match(row);
    if (agent) agent.thinking = true;
  }
  if (streaming) for (const row of streaming) {
    const agent = match(row);
    if (agent) agent.speaking = true;
  }
  if (jobs) for (const row of jobs) {
    const agent = match(row);
    if (!agent) continue;
    switch (row.status) {
      case "waiting_input":
      case "waiting_approval":
      case "waiting_children":
      case "cancelling":
      case "queued":
      case "running":
        agent.activeCount++;
        if (row.status === "waiting_input") agent.waitingInput = true;
        if (row.status === "waiting_approval") agent.waitingApproval = true;
        break;
      case "succeeded":
        if (includeTerminal) agent.completed = true;
        break;
      case "failed":
        if (includeTerminal) agent.failed = true;
        break;
    }
  }
}

function summarize(agent: AgentPresence) {
  agent.working = agent.activeCount > 0;
  agent.waiting = agent.waitingInput || agent.waitingApproval;
  if (agent.waitingApproval) agent.status = "waiting_approval";
  else if (agent.waitingInput) agent.status = "waiting_input";
  else if (agent.speaking) agent.status = "speaking";
  else if (agent.thinking) agent.status = "thinking";
  else if (agent.working) agent.status = "working";
  else if (agent.failed) agent.status = "failed";
  else if (agent.completed) agent.status = "completed";
}

/** Select one bot without allocating a roster or intermediate arrays. */
export function selectAgentPresence(
  input: AgentPresenceSnapshot & { botId?: string | null },
): AgentPresence {
  const agent = idle();
  if (input.botId) {
    collect(input, id => id === input.botId ? agent : undefined);
    summarize(agent);
  }
  return agent;
}

/** Index all observed bots in one pass. Bots without rows are absent. */
export function indexAgentPresence(
  input: AgentPresenceSnapshot,
): ReadonlyMap<string, AgentPresence> {
  const agents = new Map<string, AgentPresence>();
  collect(input, id => {
    let agent = agents.get(id);
    if (!agent) {
      agent = idle();
      agents.set(id, agent);
    }
    return agent;
  });
  for (const agent of agents.values()) summarize(agent);
  return agents;
}
