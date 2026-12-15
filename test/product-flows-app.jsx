import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AgentUI,
  AgentPanel,
  Conversation,
  Composer,
  useConversation,
} from "@shiluyuan/agent-ui-kit/react";
import { httpEventSource } from "@shiluyuan/agent-ui-kit/core";
import "@shiluyuan/agent-ui-kit/styles.css";

const source = httpEventSource({
  initialSnapshot: true,
  snapshot: () => "/snapshot",
  page: (after) => "/page?after=" + encodeURIComponent(after ?? "0"),
  stream: (after) => "/stream?after=" + encodeURIComponent(after),
});
function App() {
  const [mode, change] = useState("side");
  const [collapsed, toggle] = useState(false);
  const { state, connection } = useConversation({ sessionId: "desk", source });
  return (
    <AgentUI theme="light">
      <output data-connection={connection}>{state.sequence}</output>
      <AgentPanel
        title="Workspace"
        mode={mode}
        onModeChange={change}
        collapsed={collapsed}
        onCollapsedChange={toggle}
      >
        <Conversation state={state} connection={connection} />
        <Composer
          sessionId={state.sessionId}
          capabilities={{ send: true }}
          actions={{
            send: async () => {
              throw Error("Unexpected submission");
            },
          }}
        />
      </AgentPanel>
    </AgentUI>
  );
}
createRoot(document.querySelector("main")).render(<App />);
