"use client";
import { agentPresenceLabels, type AgentPresenceProps } from "../core/agent-presence.js";

export function AgentPresence({ presence, labels, announce }: AgentPresenceProps) {
  const { status } = presence;
  return (
    <small className="auk-presence" data-status={status} role={announce ? "status" : undefined}>
      {labels?.[status] ?? agentPresenceLabels[status]}
    </small>
  );
}
