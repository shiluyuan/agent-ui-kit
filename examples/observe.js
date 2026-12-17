import { mountDevtools } from "./devtools/index.js";

// Never dispatch message bodies, tool arguments or approval choices.
window.agentInspect = (
  { sessionId, runId, sequence, type, createdAt, data },
  source,
) => {
  const detail = { sessionId, runId, sequence, type, createdAt, source };
  if (type.startsWith("message.")) detail.role = data?.role;
  if (type === "run.status") detail.status = data?.status;
  window.dispatchEvent(new CustomEvent("agent:diagnostic", { detail }));
};
mountDevtools();
