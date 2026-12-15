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

export type AgentPresencePhase =
  | Exclude<AgentPresenceStatus, "working">
  | "queued" | "running" | "waiting_children" | "cancelling";

/** Scheduler facts only. Never derive rank or a blocker from snapshot ordering. */
export interface AgentQueueInfo {
  position?: number;
  of?: number;
  waitingForBotId?: string;
}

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

/** The selectors always supply details. Pre-existing hosts may still pass the base shape. */
export interface AgentPresenceDetails extends AgentPresence {
  phase: AgentPresencePhase;
  runningCount: number;
  queuedCount: number;
  cancellingCount: number;
  waitingChildrenCount: number;
  waitingInputCount: number;
  waitingApprovalCount: number;
  /** Number of jobs waiting specifically on the user. */
  waitingCount: number;
  /** Only unambiguous when there is a single queued job in scope. */
  queue?: AgentQueueInfo;
  /** Latest retry among active jobs, in Unix milliseconds. */
  lastRetryAt?: number;
}

export const agentPresenceLabels: Readonly<Record<AgentPresenceStatus | AgentPresencePhase, string>> = {
  queued: "Queued",
  running: "Running",
  waiting_children: "Waiting for subtasks",
  cancelling: "Stopping",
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
  presence: AgentPresence & Partial<AgentPresenceDetails>;
  labels?: Partial<typeof agentPresenceLabels>;
  /** Opt into polite announcements, typically only for the focused agent. */
  announce?: boolean;
}

export function agentPresenceLabel({ presence, labels }: AgentPresenceProps) {
  const phase = presence.phase ?? presence.status;
  return labels?.[phase] ?? labels?.[presence.status] ?? agentPresenceLabels[phase];
}

export interface AgentPresenceTarget {
  botId: string | null;
  conversationId: string;
}

export interface AgentPresenceJob extends AgentPresenceTarget {
  status: RunStatus | Payload<"task.linked">["status"];
  queue?: AgentQueueInfo;
  lastRetryAt?: number;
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

function readQueue(info: AgentQueueInfo): AgentQueueInfo | undefined {
  const { position, of, waitingForBotId } = info;
  const result: AgentQueueInfo = {};
  if (position != null && Number.isSafeInteger(position) && position > 0) {
    if (of == null || (Number.isSafeInteger(of) && of >= position)) {
      result.position = position;
      if (of != null) result.of = of;
    }
  }
  if (typeof waitingForBotId === "string" && waitingForBotId.trim())
    result.waitingForBotId = waitingForBotId;
  return result.position || result.waitingForBotId ? result : undefined;
}

function idle(): AgentPresenceDetails {
  return {
    status: "idle",
    phase: "idle",
    queuedCount: 0,
    runningCount: 0,
    cancellingCount: 0,
    waitingChildrenCount: 0,
    waitingInputCount: 0,
    waitingApprovalCount: 0,
    waitingCount: 0,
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
  lookup: (botId: string) => AgentPresenceDetails | undefined,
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
      case "waiting_input": agent.waitingInputCount++; break;
      case "waiting_approval": agent.waitingApprovalCount++; break;
      case "waiting_children": agent.waitingChildrenCount++; break;
      case "cancelling": agent.cancellingCount++; break;
      case "running": agent.runningCount++; break;
      case "queued": {
        agent.queuedCount++;
        const queue = agent.queuedCount === 1 && row.queue ? readQueue(row.queue) : undefined;
        if (queue) agent.queue = queue;
        else delete agent.queue;
        break;
      }
      case "succeeded":
        if (includeTerminal) agent.completed = true;
        continue;
      case "failed":
        if (includeTerminal) agent.failed = true;
        continue;
      default: continue;
    }
    agent.activeCount++;
    const retry = row.lastRetryAt;
    if (retry != null && Number.isSafeInteger(retry) && retry > (agent.lastRetryAt ?? -1))
      agent.lastRetryAt = retry;
  }
}

function summarize(agent: AgentPresenceDetails) {
  agent.waitingInput = agent.waitingInputCount > 0;
  agent.waitingApproval = agent.waitingApprovalCount > 0;
  agent.waitingCount = agent.waitingInputCount + agent.waitingApprovalCount;
  agent.working = agent.activeCount > 0;
  agent.waiting = agent.waitingInput || agent.waitingApproval;
  if (agent.waitingApproval) agent.status = "waiting_approval";
  else if (agent.waitingInput) agent.status = "waiting_input";
  else if (agent.speaking) agent.status = "speaking";
  else if (agent.thinking) agent.status = "thinking";
  else if (agent.working) agent.status = "working";
  else if (agent.failed) agent.status = "failed";
  else if (agent.completed) agent.status = "completed";

  if (agent.status !== "working") agent.phase = agent.status;
  else if (agent.runningCount) agent.phase = "running";
  else if (agent.cancellingCount) agent.phase = "cancelling";
  else if (agent.waitingChildrenCount) agent.phase = "waiting_children";
  else agent.phase = "queued";
}

/** Select one bot without allocating a roster or intermediate arrays. */
export function selectAgentPresence(
  input: AgentPresenceSnapshot & { botId?: string | null },
): AgentPresenceDetails {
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
): ReadonlyMap<string, AgentPresenceDetails> {
  const agents = new Map<string, AgentPresenceDetails>();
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
