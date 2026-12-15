"use client";
import { agentPresenceLabel, type AgentPresenceProps } from "../core/agent-presence.js";

export function AgentPresence({ presence, labels, announce }: AgentPresenceProps) {
  const { status } = presence;
  return (
    <small className="auk-presence" data-status={status} data-phase={presence.phase} role={announce ? "status" : undefined}>
      {agentPresenceLabel({ presence, labels })}
    </small>
  );
}
