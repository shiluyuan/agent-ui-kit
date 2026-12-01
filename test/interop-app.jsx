import React from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  Conversation,
  useConversation,
  RunTree,
} from "../dist/react/index.js";
import { httpEventSource } from "../dist/core/index.js";
import "../dist/styles.css";
const source = httpEventSource({
  initialSnapshot: true,
  page: (c) => "/page?after=" + encodeURIComponent(c ?? "0"),
  snapshot: () => "/snapshot",
  stream: (c) => "/stream?after=" + encodeURIComponent(c),
});
const actions = {
  async resolveApproval(p) {
    const res = await fetch("/decision", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(p),
    });
    if (!res.ok) throw Error("Host declined response");
  },
};
function App() {
  const { state, connection, resume } = useConversation({
    sessionId: "integration",
    source,
  });
  return (
    <AgentUI theme="light">
      {resume && <button onClick={resume}>Resume conversation</button>}
      <RunTree state={state} />
      <Conversation
        state={state}
        connection={connection}
        actions={actions}
        capabilities={{ resolveApproval: true }}
      />
    </AgentUI>
  );
}
createRoot(document.querySelector("main")).render(<App />);
